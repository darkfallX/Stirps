use anchor_lang::prelude::*;
use stirps_core::{sgt, split};

use crate::constants::*;
use crate::error::{CoreResultExt, StirpsError};
use crate::state::{CommitRecord, Launch, LaunchState, PassKind};
use crate::util::{now, sol_transfer};

#[event]
pub struct Committed {
    pub launch: Pubkey,
    pub buyer: Pubkey,
    pub sgt_mint: Pubkey,
    pub level: u8,
    pub deposit_lamports: u64,
    pub pass_kind: PassKind,
}

/// Shared by every commit path once the phone has been proven.
/// The `CommitRecord` was just created by `init`, so a second commit for the
/// same `(launch, sgt_mint)` has already failed before reaching here.
#[allow(clippy::too_many_arguments)]
pub(crate) fn record_commit<'info>(
    launch: &mut Launch,
    launch_key: Pubkey,
    record: &mut CommitRecord,
    record_bump: u8,
    buyer: &AccountInfo<'info>,
    sol_vault: &AccountInfo<'info>,
    system_program: &AccountInfo<'info>,
    sgt_mint: Pubkey,
    level: u8,
    pass_kind: PassKind,
) -> Result<()> {
    require!(launch.state == LaunchState::Live, StirpsError::WrongState);
    let t = now()?;
    require!(
        t >= launch.window_start && t < launch.window_end,
        StirpsError::WindowNotOpen
    );
    require!((1..=10).contains(&level), StirpsError::InvalidLevel);

    let deposit = split::deposit_for_level(
        launch.per_phone_cap,
        level,
        launch.price_num,
        launch.price_den,
    )
    .core()?;

    let slot = (level - 1) as usize;
    launch.commit_buckets[slot] = launch.commit_buckets[slot]
        .checked_add(1)
        .ok_or(StirpsError::Overflow)?;
    launch.total_participants = launch
        .total_participants
        .checked_add(1)
        .ok_or(StirpsError::Overflow)?;
    launch.total_deposited_lamports = launch
        .total_deposited_lamports
        .checked_add(deposit)
        .ok_or(StirpsError::Overflow)?;

    record.launch = launch_key;
    record.buyer = buyer.key();
    record.sgt_mint = sgt_mint;
    record.level = level;
    record.deposit_lamports = deposit;
    record.pass_kind = pass_kind;
    record.tokens_claimed = 0;
    record.refund_claimed = false;
    record.refunded_lamports = 0;
    record.bump = record_bump;

    sol_transfer(system_program, buyer, sol_vault, deposit, &[])?;

    emit!(Committed {
        launch: launch_key,
        buyer: buyer.key(),
        sgt_mint,
        level,
        deposit_lamports: deposit,
        pass_kind,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct CommitDirect<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,

    #[account(
        mut,
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump
    )]
    pub launch: Box<Account<'info, Launch>>,

    /// CHECK: verified byte-for-byte by `stirps_core::sgt::check_sgt_mint`,
    /// with its owner taken from the runtime.
    pub sgt_mint: UncheckedAccount<'info>,

    /// CHECK: verified by `stirps_core::sgt::check_sgt_token_account`
    /// (Token-2022, this mint, owned by `buyer`, amount 1, initialized or frozen).
    pub sgt_token_account: UncheckedAccount<'info>,

    #[account(
        init,
        payer = buyer,
        space = 8 + CommitRecord::INIT_SPACE,
        seeds = [COMMIT_SEED, launch.key().as_ref(), sgt_mint.key().as_ref()],
        bump
    )]
    pub commit_record: Box<Account<'info, CommitRecord>>,

    #[account(mut, seeds = [SOL_VAULT_SEED, launch.key().as_ref()], bump = launch.sol_vault_bump)]
    pub sol_vault: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

/// Mainnet path: the program reads the SGT itself.
pub fn commit_direct(ctx: Context<CommitDirect>, level: u8) -> Result<()> {
    let mint_info = ctx.accounts.sgt_mint.to_account_info();
    let mint_key = mint_info.key();
    sgt::check_sgt_mint(
        &mint_info.owner.to_bytes(),
        &mint_key.to_bytes(),
        &mint_info.try_borrow_data()?,
    )
    .core()?;

    let ta_info = ctx.accounts.sgt_token_account.to_account_info();
    sgt::check_sgt_token_account(
        &ta_info.owner.to_bytes(),
        &ta_info.try_borrow_data()?,
        &mint_key.to_bytes(),
        &ctx.accounts.buyer.key().to_bytes(),
    )
    .core()?;

    let launch_key = ctx.accounts.launch.key();
    let bump = ctx.bumps.commit_record;
    record_commit(
        &mut ctx.accounts.launch,
        launch_key,
        &mut ctx.accounts.commit_record,
        bump,
        &ctx.accounts.buyer.to_account_info(),
        &ctx.accounts.sol_vault.to_account_info(),
        &ctx.accounts.system_program.to_account_info(),
        mint_key,
        level,
        PassKind::DirectSgt,
    )
}

#[cfg(feature = "devnet")]
pub use pass::*;

/// Devnet only. Not compiled into the default (mainnet) build.
#[cfg(feature = "devnet")]
pub mod pass {
    use super::*;
    use crate::state::Config;
    use stirps_core::pass::{
        check_expiry, pass_message, verify_ed25519_instruction, PassFields,
        PassKind as CorePassKind,
    };

    #[derive(Accounts)]
    #[instruction(level: u8, sgt_mint: Pubkey)]
    pub struct CommitWithPass<'info> {
        #[account(mut)]
        pub buyer: Signer<'info>,

        #[account(seeds = [CONFIG_SEED], bump = config.bump)]
        pub config: Box<Account<'info, Config>>,

        #[account(
            mut,
            seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
            bump = launch.bump
        )]
        pub launch: Box<Account<'info, Launch>>,

        /// Seeded by the SGT mint (Seeker pass) or the judge pseudo-mint
        /// (Judge pass); the signed pass binds this value.
        #[account(
            init,
            payer = buyer,
            space = 8 + CommitRecord::INIT_SPACE,
            seeds = [COMMIT_SEED, launch.key().as_ref(), sgt_mint.as_ref()],
            bump
        )]
        pub commit_record: Box<Account<'info, CommitRecord>>,

        #[account(mut, seeds = [SOL_VAULT_SEED, launch.key().as_ref()], bump = launch.sol_vault_bump)]
        pub sol_vault: SystemAccount<'info>,

        /// CHECK: address pinned to the instructions sysvar.
        #[account(address = solana_instructions_sysvar::ID)]
        pub instructions_sysvar: UncheckedAccount<'info>,

        pub system_program: Program<'info, System>,
    }

    pub fn commit_with_pass(
        ctx: Context<CommitWithPass>,
        level: u8,
        sgt_mint: Pubkey,
        expiry: i64,
        is_judge_pass: bool,
    ) -> Result<()> {
        // The instruction right before this one must be the Ed25519 precompile.
        let ix_sysvar = ctx.accounts.instructions_sysvar.to_account_info();
        let current = solana_instructions_sysvar::load_current_index_checked(&ix_sysvar)?;
        require!(current >= 1, StirpsError::PassMissing);
        let ed_ix = solana_instructions_sysvar::load_instruction_at_checked(
            (current - 1) as usize,
            &ix_sysvar,
        )?;
        require!(
            ed_ix.program_id.as_ref() == solana_sdk_ids::ed25519_program::ID.as_ref(),
            StirpsError::PassMissing
        );

        check_expiry(expiry, now()?).core()?;
        let kind = if is_judge_pass {
            CorePassKind::Judge
        } else {
            CorePassKind::Seeker
        };
        let launch_key = ctx.accounts.launch.key();
        let message = pass_message(&PassFields {
            kind,
            program_id: crate::ID.to_bytes(),
            cluster: PASS_CLUSTER,
            launch: launch_key.to_bytes(),
            buyer: ctx.accounts.buyer.key().to_bytes(),
            mint: sgt_mint.to_bytes(),
            expiry,
        });
        verify_ed25519_instruction(
            &ed_ix.data,
            &ctx.accounts.config.pass_signer.to_bytes(),
            message.as_bytes(),
        )
        .core()?;

        let bump = ctx.bumps.commit_record;
        record_commit(
            &mut ctx.accounts.launch,
            launch_key,
            &mut ctx.accounts.commit_record,
            bump,
            &ctx.accounts.buyer.to_account_info(),
            &ctx.accounts.sol_vault.to_account_info(),
            &ctx.accounts.system_program.to_account_info(),
            sgt_mint,
            level,
            if is_judge_pass {
                PassKind::DevnetJudgePass
            } else {
                PassKind::DevnetSeekerPass
            },
        )
    }
}
