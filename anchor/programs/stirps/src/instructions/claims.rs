use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};
use stirps_core::split;

use crate::constants::*;
use crate::error::{CoreResultExt, StirpsError};
use crate::state::{CommitRecord, Launch, LaunchState};
use crate::util::{now, sol_transfer};

#[event]
pub struct Claimed {
    pub launch: Pubkey,
    pub buyer: Pubkey,
    pub coins: u64,
    pub refund_lamports: u64,
}

/// What one buyer is owed after the split.
fn buyer_terms(launch: &Launch, record: &CommitRecord) -> Result<(u64, u64)> {
    let committed = split::level_amount(launch.per_phone_cap, record.level).core()?;
    let outcome = split::SplitOutcome {
        oversubscribed: launch.oversubscribed,
        boundary: launch.boundary,
        cap_star: launch.cap_star,
        allocated: launch.total_allocated_coins,
        leftover: launch.leftover_coins,
    };
    let allocated = split::allocation(&outcome, committed);
    let cost = split::cost_lamports(allocated, launch.price_num, launch.price_den).core()?;
    let refund = split::refund_lamports(record.deposit_lamports, cost).core()?;
    Ok((allocated, refund))
}

fn pay_refund<'info>(
    launch: &Launch,
    launch_key: Pubkey,
    sol_vault: &AccountInfo<'info>,
    buyer: &AccountInfo<'info>,
    system: &AccountInfo<'info>,
    lamports: u64,
) -> Result<()> {
    let seeds: &[&[u8]] = &[
        SOL_VAULT_SEED,
        launch_key.as_ref(),
        &[launch.sol_vault_bump],
    ];
    sol_transfer(system, sol_vault, buyer, lamports, &[seeds])
}

// ---------------------------------------------------------------- excess refund

#[derive(Accounts)]
pub struct ClaimExcessRefund<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump
    )]
    pub launch: Box<Account<'info, Launch>>,
    #[account(
        mut,
        seeds = [COMMIT_SEED, launch.key().as_ref(), commit_record.sgt_mint.as_ref()],
        bump = commit_record.bump,
        has_one = buyer @ StirpsError::NotCommitOwner,
        has_one = launch @ StirpsError::AccountMismatch
    )]
    pub commit_record: Box<Account<'info, CommitRecord>>,
    #[account(mut, seeds = [SOL_VAULT_SEED, launch.key().as_ref()], bump = launch.sol_vault_bump)]
    pub sol_vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// After the window closes, a buyer takes back the SOL they weren't charged.
pub fn claim_excess_refund(ctx: Context<ClaimExcessRefund>) -> Result<()> {
    let l = &ctx.accounts.launch;
    require!(
        l.state == LaunchState::Closed || l.state == LaunchState::PoolOpen,
        StirpsError::WrongState
    );
    require!(
        !ctx.accounts.commit_record.refund_claimed,
        StirpsError::AlreadyClaimed
    );
    let (_, refund) = buyer_terms(l, &ctx.accounts.commit_record)?;
    ctx.accounts.commit_record.refund_claimed = true;
    ctx.accounts.commit_record.refunded_lamports = refund;
    pay_refund(
        l,
        l.key(),
        &ctx.accounts.sol_vault.to_account_info(),
        &ctx.accounts.buyer.to_account_info(),
        &ctx.accounts.system_program.to_account_info(),
        refund,
    )?;
    emit!(Claimed {
        launch: l.key(),
        buyer: ctx.accounts.buyer.key(),
        coins: 0,
        refund_lamports: refund,
    });
    Ok(())
}

// ---------------------------------------------------------------- claim coins

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump
    )]
    pub launch: Box<Account<'info, Launch>>,
    #[account(
        mut,
        seeds = [COMMIT_SEED, launch.key().as_ref(), commit_record.sgt_mint.as_ref()],
        bump = commit_record.bump,
        has_one = buyer @ StirpsError::NotCommitOwner,
        has_one = launch @ StirpsError::AccountMismatch
    )]
    pub commit_record: Box<Account<'info, CommitRecord>>,
    #[account(address = launch.coin_mint, mint::token_program = coin_token_program)]
    pub coin_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [SALE_VAULT_SEED, launch.key().as_ref()], bump = launch.sale_vault_bump)]
    pub sale_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = coin_mint,
        associated_token::authority = buyer,
        associated_token::token_program = coin_token_program
    )]
    pub buyer_token_account: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, seeds = [SOL_VAULT_SEED, launch.key().as_ref()], bump = launch.sol_vault_bump)]
    pub sol_vault: SystemAccount<'info>,
    #[account(address = launch.coin_token_program)]
    pub coin_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/// After the pool opens: any unpaid excess refund, plus the coins vested so far.
pub fn claim(ctx: Context<Claim>) -> Result<()> {
    let l = &ctx.accounts.launch;
    require!(l.state == LaunchState::PoolOpen, StirpsError::WrongState);
    let (allocated, refund_due) = buyer_terms(l, &ctx.accounts.commit_record)?;

    let mut refund = 0;
    if !ctx.accounts.commit_record.refund_claimed {
        refund = refund_due;
        ctx.accounts.commit_record.refund_claimed = true;
        ctx.accounts.commit_record.refunded_lamports = refund;
        pay_refund(
            l,
            l.key(),
            &ctx.accounts.sol_vault.to_account_info(),
            &ctx.accounts.buyer.to_account_info(),
            &ctx.accounts.system_program.to_account_info(),
            refund,
        )?;
    }

    let vested = split::vested_amount(
        allocated,
        l.tge_unlock_bps,
        l.vesting_duration_secs,
        l.pool_opened_at,
        now()?,
    )
    .core()?;
    let coins = vested
        .checked_sub(ctx.accounts.commit_record.tokens_claimed)
        .ok_or(StirpsError::Overflow)?;
    require!(coins > 0 || refund > 0, StirpsError::NothingToClaim);

    if coins > 0 {
        ctx.accounts.commit_record.tokens_claimed = vested;
        let creator = l.creator;
        let id = l.launch_id.to_le_bytes();
        let seeds: &[&[u8]] = &[LAUNCH_SEED, creator.as_ref(), &id, &[l.bump]];
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.coin_token_program.key(),
                TransferChecked {
                    from: ctx.accounts.sale_vault.to_account_info(),
                    mint: ctx.accounts.coin_mint.to_account_info(),
                    to: ctx.accounts.buyer_token_account.to_account_info(),
                    authority: l.to_account_info(),
                },
            )
            .with_signer(&[seeds]),
            coins,
            ctx.accounts.coin_mint.decimals,
        )?;
    }

    emit!(Claimed {
        launch: l.key(),
        buyer: ctx.accounts.buyer.key(),
        coins,
        refund_lamports: refund,
    });
    Ok(())
}

// ---------------------------------------------------------------- failed launch

#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump
    )]
    pub launch: Box<Account<'info, Launch>>,
    #[account(
        mut,
        seeds = [COMMIT_SEED, launch.key().as_ref(), commit_record.sgt_mint.as_ref()],
        bump = commit_record.bump,
        has_one = buyer @ StirpsError::NotCommitOwner,
        has_one = launch @ StirpsError::AccountMismatch
    )]
    pub commit_record: Box<Account<'info, CommitRecord>>,
    #[account(mut, seeds = [SOL_VAULT_SEED, launch.key().as_ref()], bump = launch.sol_vault_bump)]
    pub sol_vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// Failed launch: every buyer gets 100% of their deposit back (minus any excess
/// refund already paid). The creator can't touch it.
pub fn refund(ctx: Context<Refund>) -> Result<()> {
    let l = &ctx.accounts.launch;
    require!(l.state == LaunchState::Failed, StirpsError::WrongState);
    // A buyer who already took their excess refund (before a stuck launch was
    // failed) gets only the rest of their deposit.
    let record = &ctx.accounts.commit_record;
    let amount = record
        .deposit_lamports
        .checked_sub(record.refunded_lamports)
        .ok_or(StirpsError::Overflow)?;
    require!(amount > 0, StirpsError::AlreadyClaimed);
    ctx.accounts.commit_record.refund_claimed = true;
    ctx.accounts.commit_record.refunded_lamports = ctx.accounts.commit_record.deposit_lamports;
    pay_refund(
        l,
        l.key(),
        &ctx.accounts.sol_vault.to_account_info(),
        &ctx.accounts.buyer.to_account_info(),
        &ctx.accounts.system_program.to_account_info(),
        amount,
    )?;
    emit!(Claimed {
        launch: l.key(),
        buyer: ctx.accounts.buyer.key(),
        coins: 0,
        refund_lamports: amount,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct ReclaimFailed<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        mut,
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump,
        has_one = creator @ StirpsError::NotCreator
    )]
    pub launch: Box<Account<'info, Launch>>,
    #[account(address = launch.coin_mint, mint::token_program = coin_token_program)]
    pub coin_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, seeds = [SALE_VAULT_SEED, launch.key().as_ref()], bump = launch.sale_vault_bump)]
    pub sale_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// The creator's ATA, created if they closed it after `create_launch`.
    #[account(
        init_if_needed,
        payer = creator,
        associated_token::mint = coin_mint,
        associated_token::authority = creator,
        associated_token::token_program = coin_token_program
    )]
    pub creator_coin_account: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, seeds = [POOL_PAYER_SEED, launch.key().as_ref()], bump = launch.pool_payer_bump)]
    pub pool_payer: SystemAccount<'info>,
    #[account(address = launch.coin_token_program)]
    pub coin_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/// Failed launch: the creator takes back every coin and the pool reserve.
/// Buyers' SOL is untouched (they use `refund`).
pub fn reclaim_failed(ctx: Context<ReclaimFailed>) -> Result<()> {
    let l = &ctx.accounts.launch;
    require!(l.state == LaunchState::Failed, StirpsError::WrongState);
    require!(!l.creator_reclaimed_failed, StirpsError::AlreadyClaimed);
    let launch_key = l.key();
    let creator = l.creator;
    let id = l.launch_id.to_le_bytes();
    let launch_seeds: &[&[u8]] = &[LAUNCH_SEED, creator.as_ref(), &id, &[l.bump]];
    let payer_seeds: &[&[u8]] = &[POOL_PAYER_SEED, launch_key.as_ref(), &[l.pool_payer_bump]];

    let coins = ctx.accounts.sale_vault.amount;
    if coins > 0 {
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.coin_token_program.key(),
                TransferChecked {
                    from: ctx.accounts.sale_vault.to_account_info(),
                    mint: ctx.accounts.coin_mint.to_account_info(),
                    to: ctx.accounts.creator_coin_account.to_account_info(),
                    authority: l.to_account_info(),
                },
            )
            .with_signer(&[launch_seeds]),
            coins,
            ctx.accounts.coin_mint.decimals,
        )?;
    }
    let reserve = ctx.accounts.pool_payer.lamports();
    sol_transfer(
        &ctx.accounts.system_program.to_account_info(),
        &ctx.accounts.pool_payer.to_account_info(),
        &ctx.accounts.creator.to_account_info(),
        reserve,
        &[payer_seeds],
    )?;
    ctx.accounts.launch.creator_reclaimed_failed = true;
    Ok(())
}

// ---------------------------------------------------------------- creator proceeds

#[derive(Accounts)]
pub struct ClaimCreatorProceeds<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        mut,
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump,
        has_one = creator @ StirpsError::NotCreator
    )]
    pub launch: Box<Account<'info, Launch>>,
    #[account(mut, seeds = [SOL_VAULT_SEED, launch.key().as_ref()], bump = launch.sol_vault_bump)]
    pub sol_vault: SystemAccount<'info>,
    #[account(mut, seeds = [POOL_PAYER_SEED, launch.key().as_ref()], bump = launch.pool_payer_bump)]
    pub pool_payer: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// After the pool opens, the creator takes their share of the raise and
/// whatever is left of the pool reserve. Buyers' refunds stay in the vault.
pub fn claim_creator_proceeds(ctx: Context<ClaimCreatorProceeds>) -> Result<()> {
    let l = &ctx.accounts.launch;
    require!(l.state == LaunchState::PoolOpen, StirpsError::WrongState);
    require!(!l.creator_sol_claimed, StirpsError::AlreadyClaimed);
    let launch_key = l.key();
    let vault_seeds: &[&[u8]] = &[SOL_VAULT_SEED, launch_key.as_ref(), &[l.sol_vault_bump]];
    let payer_seeds: &[&[u8]] = &[POOL_PAYER_SEED, launch_key.as_ref(), &[l.pool_payer_bump]];
    let system = ctx.accounts.system_program.to_account_info();
    let creator = ctx.accounts.creator.to_account_info();

    sol_transfer(
        &system,
        &ctx.accounts.sol_vault.to_account_info(),
        &creator,
        l.creator_sol_lamports,
        &[vault_seeds],
    )?;
    let leftover_reserve = ctx.accounts.pool_payer.lamports();
    sol_transfer(
        &system,
        &ctx.accounts.pool_payer.to_account_info(),
        &creator,
        leftover_reserve,
        &[payer_seeds],
    )?;
    ctx.accounts.launch.creator_sol_claimed = true;
    Ok(())
}

// ---------------------------------------------------------------- close commit

#[derive(Accounts)]
pub struct CloseCommit<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump
    )]
    pub launch: Box<Account<'info, Launch>>,
    #[account(
        mut,
        close = buyer,
        seeds = [COMMIT_SEED, launch.key().as_ref(), commit_record.sgt_mint.as_ref()],
        bump = commit_record.bump,
        has_one = buyer @ StirpsError::NotCommitOwner,
        has_one = launch @ StirpsError::AccountMismatch
    )]
    pub commit_record: Box<Account<'info, CommitRecord>>,
}

/// Returns the CommitRecord's rent to the buyer once everything owed is settled.
///
/// Security invariant: this only succeeds in the terminal states `PoolOpen`
/// and `Failed`. Commits require `Live`, and no instruction ever moves a
/// launch back to `Live` (Live -> Closed | Failed; Closed -> PoolOpen | Failed),
/// so closing the record can never let the same SGT commit twice.
pub fn close_commit(ctx: Context<CloseCommit>) -> Result<()> {
    let l = &ctx.accounts.launch;
    let r = &ctx.accounts.commit_record;
    match l.state {
        LaunchState::PoolOpen => {
            let (allocated, _) = buyer_terms(l, r)?;
            require!(
                r.refund_claimed && r.tokens_claimed == allocated,
                StirpsError::CommitNotSettled
            );
        }
        LaunchState::Failed => {
            require!(
                r.refunded_lamports == r.deposit_lamports,
                StirpsError::CommitNotSettled
            );
        }
        LaunchState::Live | LaunchState::Closed => return err!(StirpsError::WrongState),
    }
    Ok(())
}
