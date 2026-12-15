use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::associated_token::{
    self, get_associated_token_address_with_program_id, AssociatedToken,
};
use anchor_spl::token::{self, Token};
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface};

use crate::constants::*;
use crate::error::StirpsError;
use crate::raydium;
use crate::state::{Launch, LaunchState, UnsoldPolicy};
use crate::util::{now, sol_transfer};

#[event]
pub struct PoolOpened {
    pub launch: Pubkey,
    pub pool_state: Pubkey,
    pub lp_mint: Pubkey,
    pub pool_sol_lamports: u64,
    pub pool_coins: u64,
    pub lp_burned: u64,
    pub opened_at: i64,
}

#[derive(Accounts)]
pub struct OpenPool<'info> {
    /// Anyone may open the pool once the window has closed; pays only the tx fee.
    pub cranker: Signer<'info>,

    #[account(
        mut,
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump
    )]
    pub launch: Box<Account<'info, Launch>>,

    /// Writable: under `UnsoldPolicy::Burn` the unsold coins are burned, and an
    /// SPL burn lowers the mint's supply. (Caught on the validator: read-only
    /// here made every Burn-policy launch unable to open its pool.)
    #[account(mut, address = launch.coin_mint, mint::token_program = coin_token_program)]
    pub coin_mint: Box<InterfaceAccount<'info, Mint>>,

    /// CHECK: pinned to the wrapped SOL mint.
    #[account(address = NATIVE_MINT)]
    pub wsol_mint: UncheckedAccount<'info>,

    #[account(mut, seeds = [SALE_VAULT_SEED, launch.key().as_ref()], bump = launch.sale_vault_bump)]
    pub sale_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(mut, seeds = [SOL_VAULT_SEED, launch.key().as_ref()], bump = launch.sol_vault_bump)]
    pub sol_vault: SystemAccount<'info>,

    #[account(mut, seeds = [POOL_PAYER_SEED, launch.key().as_ref()], bump = launch.pool_payer_bump)]
    pub pool_payer: SystemAccount<'info>,

    /// CHECK: Stirps PDA used as Raydium's `pool_state` so nobody can squat
    /// the pool. Must still be an unused system account.
    #[account(mut, seeds = [POOL_STATE_SEED, launch.key().as_ref()], bump = launch.pool_state_bump)]
    pub pool_state: UncheckedAccount<'info>,

    /// CHECK: pool_payer's WSOL ATA (classic Token); created here if missing.
    #[account(mut, address = get_associated_token_address_with_program_id(&pool_payer.key(), &NATIVE_MINT, &token::ID))]
    pub payer_wsol: UncheckedAccount<'info>,

    /// CHECK: pool_payer's launch-coin ATA; created here if missing.
    #[account(mut, address = get_associated_token_address_with_program_id(&pool_payer.key(), &launch.coin_mint, &launch.coin_token_program))]
    pub payer_coin: UncheckedAccount<'info>,

    /// CHECK: pool_payer's LP ATA, created by Raydium (LP mint is classic Token).
    #[account(mut, address = get_associated_token_address_with_program_id(&pool_payer.key(), &lp_mint.key(), &token::ID))]
    pub payer_lp: UncheckedAccount<'info>,

    /// CHECK: address pinned to the launch creator (authority of their ATA).
    #[account(address = launch.creator)]
    pub creator: UncheckedAccount<'info>,

    /// CHECK: the creator's launch-coin ATA, address pinned. Created
    /// idempotently (paid by pool_payer) only when unsold coins return to the
    /// creator, so a sold-out or Burn launch never touches it, and a creator
    /// who closed their ATA can't brick `open_pool`.
    #[account(
        mut,
        address = get_associated_token_address_with_program_id(&launch.creator, &launch.coin_mint, &launch.coin_token_program)
    )]
    pub creator_coin_account: UncheckedAccount<'info>,

    /// CHECK: pinned to the verified Raydium CPMM program for this cluster.
    #[account(address = raydium::CPMM_PROGRAM)]
    pub cpmm_program: UncheckedAccount<'info>,
    /// CHECK: pinned to the verified index-0 amm_config for this cluster.
    #[account(address = raydium::AMM_CONFIG)]
    pub amm_config: UncheckedAccount<'info>,
    /// CHECK: Raydium checks this PDA (`vault_and_lp_mint_auth_seed`).
    pub raydium_authority: UncheckedAccount<'info>,
    /// CHECK: Raydium creates and checks it (`pool_lp_mint`, pool_state).
    #[account(mut)]
    pub lp_mint: UncheckedAccount<'info>,
    /// CHECK: Raydium creates and checks it (`pool_vault`, pool_state, mint).
    #[account(mut)]
    pub token_0_vault: UncheckedAccount<'info>,
    /// CHECK: Raydium creates and checks it.
    #[account(mut)]
    pub token_1_vault: UncheckedAccount<'info>,
    /// CHECK: Raydium creates and checks it (`observation`, pool_state).
    #[account(mut)]
    pub observation_state: UncheckedAccount<'info>,
    /// CHECK: pinned to Raydium's verified fee receiver for this cluster.
    #[account(mut, address = raydium::CREATE_POOL_FEE)]
    pub create_pool_fee: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
    #[account(address = launch.coin_token_program)]
    pub coin_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

pub fn open_pool(ctx: Context<OpenPool>) -> Result<()> {
    let a = &ctx.accounts;
    require!(
        a.launch.state == LaunchState::Closed,
        StirpsError::WrongState
    );
    let pool_state_info = a.pool_state.to_account_info();
    require!(
        pool_state_info.owner == &anchor_lang::system_program::ID
            && pool_state_info.data_is_empty(),
        StirpsError::PoolStateInUse
    );

    // Each step is its own non-inlined function so no single SBF stack frame
    // exceeds the 4 KiB limit (the one-function version measured 5,632 bytes).
    step_unsold(a)?;
    step_fund_pool(a)?;
    let t = now()?;
    step_raydium_initialize(a, t)?;
    let lp_amount = step_burn_lp_and_close(a)?;

    // Record.
    let launch_key = a.launch.key();
    let pool_state_key = a.pool_state.key();
    let lp_mint_key = a.lp_mint.key();
    let pool_sol = a.launch.pool_sol_lamports;
    let pool_coins = a.launch.pool_coin_amount;
    let l = &mut ctx.accounts.launch;
    l.pool_state = pool_state_key;
    l.lp_mint = lp_mint_key;
    l.lp_burn_amount = lp_amount;
    l.pool_opened_at = t;
    l.state = LaunchState::PoolOpen;

    emit!(PoolOpened {
        launch: launch_key,
        pool_state: pool_state_key,
        lp_mint: lp_mint_key,
        pool_sol_lamports: pool_sol,
        pool_coins,
        lp_burned: lp_amount,
        opened_at: t,
    });
    Ok(())
}

/// 1. Unsold coins: back to the creator's ATA (created if missing), or burned
///    from the sale vault. Nothing happens when unsold == 0.
#[inline(never)]
fn step_unsold(a: &OpenPool<'_>) -> Result<()> {
    let unsold = a.launch.unsold_coins;
    if unsold == 0 {
        return Ok(());
    }
    let launch_key = a.launch.key();
    let creator = a.launch.creator;
    let launch_id = a.launch.launch_id.to_le_bytes();
    let launch_bump = [a.launch.bump];
    let launch_seeds: &[&[u8]] = &[LAUNCH_SEED, creator.as_ref(), &launch_id, &launch_bump];
    let payer_bump = [a.launch.pool_payer_bump];
    let payer_seeds: &[&[u8]] = &[POOL_PAYER_SEED, launch_key.as_ref(), &payer_bump];
    match a.launch.unsold_policy {
        UnsoldPolicy::ReturnToCreator => {
            associated_token::create_idempotent(
                CpiContext::new(
                    a.associated_token_program.key(),
                    associated_token::Create {
                        payer: a.pool_payer.to_account_info(),
                        associated_token: a.creator_coin_account.to_account_info(),
                        authority: a.creator.to_account_info(),
                        mint: a.coin_mint.to_account_info(),
                        system_program: a.system_program.to_account_info(),
                        token_program: a.coin_token_program.to_account_info(),
                    },
                )
                .with_signer(&[payer_seeds]),
            )?;
            token_interface::transfer_checked(
                CpiContext::new(
                    a.coin_token_program.key(),
                    token_interface::TransferChecked {
                        from: a.sale_vault.to_account_info(),
                        mint: a.coin_mint.to_account_info(),
                        to: a.creator_coin_account.to_account_info(),
                        authority: a.launch.to_account_info(),
                    },
                )
                .with_signer(&[launch_seeds]),
                unsold,
                a.coin_mint.decimals,
            )
        }
        UnsoldPolicy::Burn => token_interface::burn(
            CpiContext::new(
                a.coin_token_program.key(),
                token_interface::Burn {
                    mint: a.coin_mint.to_account_info(),
                    from: a.sale_vault.to_account_info(),
                    authority: a.launch.to_account_info(),
                },
            )
            .with_signer(&[launch_seeds]),
            unsold,
        ),
    }
}

/// 2-3. pool_payer's WSOL ATA funded straight from the SOL vault (then synced),
///      and its coin ATA funded from the sale vault.
#[inline(never)]
fn step_fund_pool(a: &OpenPool<'_>) -> Result<()> {
    let launch_key = a.launch.key();
    let creator = a.launch.creator;
    let launch_id = a.launch.launch_id.to_le_bytes();
    let launch_bump = [a.launch.bump];
    let launch_seeds: &[&[u8]] = &[LAUNCH_SEED, creator.as_ref(), &launch_id, &launch_bump];
    let vault_bump = [a.launch.sol_vault_bump];
    let sol_vault_seeds: &[&[u8]] = &[SOL_VAULT_SEED, launch_key.as_ref(), &vault_bump];
    let payer_bump = [a.launch.pool_payer_bump];
    let payer_seeds: &[&[u8]] = &[POOL_PAYER_SEED, launch_key.as_ref(), &payer_bump];
    let system = a.system_program.to_account_info();

    associated_token::create_idempotent(
        CpiContext::new(
            a.associated_token_program.key(),
            associated_token::Create {
                payer: a.pool_payer.to_account_info(),
                associated_token: a.payer_wsol.to_account_info(),
                authority: a.pool_payer.to_account_info(),
                mint: a.wsol_mint.to_account_info(),
                system_program: system.clone(),
                token_program: a.token_program.to_account_info(),
            },
        )
        .with_signer(&[payer_seeds]),
    )?;
    sol_transfer(
        &system,
        &a.sol_vault.to_account_info(),
        &a.payer_wsol.to_account_info(),
        a.launch.pool_sol_lamports,
        &[sol_vault_seeds],
    )?;
    token::sync_native(CpiContext::new(
        a.token_program.key(),
        token::SyncNative {
            account: a.payer_wsol.to_account_info(),
        },
    ))?;

    associated_token::create_idempotent(
        CpiContext::new(
            a.associated_token_program.key(),
            associated_token::Create {
                payer: a.pool_payer.to_account_info(),
                associated_token: a.payer_coin.to_account_info(),
                authority: a.pool_payer.to_account_info(),
                mint: a.coin_mint.to_account_info(),
                system_program: system,
                token_program: a.coin_token_program.to_account_info(),
            },
        )
        .with_signer(&[payer_seeds]),
    )?;
    token_interface::transfer_checked(
        CpiContext::new(
            a.coin_token_program.key(),
            token_interface::TransferChecked {
                from: a.sale_vault.to_account_info(),
                mint: a.coin_mint.to_account_info(),
                to: a.payer_coin.to_account_info(),
                authority: a.launch.to_account_info(),
            },
        )
        .with_signer(&[launch_seeds]),
        a.launch.pool_coin_amount,
        a.coin_mint.decimals,
    )
}

/// 4-5. Canonical mint order (token_0 < token_1), then Raydium CPMM `initialize`
///      signed by pool_payer (creator) and the Stirps pool_state PDA. The 20
///      keys and 20 account infos live on the heap, not the 4 KiB stack.
#[inline(never)]
fn step_raydium_initialize(a: &OpenPool<'_>, t: i64) -> Result<()> {
    let launch_key = a.launch.key();
    let payer_bump = [a.launch.pool_payer_bump];
    let payer_seeds: &[&[u8]] = &[POOL_PAYER_SEED, launch_key.as_ref(), &payer_bump];
    let state_bump = [a.launch.pool_state_bump];
    let pool_state_seeds: &[&[u8]] = &[POOL_STATE_SEED, launch_key.as_ref(), &state_bump];

    let pool_sol = a.launch.pool_sol_lamports;
    let pool_coins = a.launch.pool_coin_amount;
    let wsol_first = NATIVE_MINT < a.launch.coin_mint;
    let (m0, m1, c0, c1, p0, p1, amt0, amt1) = if wsol_first {
        (
            NATIVE_MINT,
            a.launch.coin_mint,
            a.payer_wsol.key(),
            a.payer_coin.key(),
            token::ID,
            a.launch.coin_token_program,
            pool_sol,
            pool_coins,
        )
    } else {
        (
            a.launch.coin_mint,
            NATIVE_MINT,
            a.payer_coin.key(),
            a.payer_wsol.key(),
            a.launch.coin_token_program,
            token::ID,
            pool_coins,
            pool_sol,
        )
    };
    let keys = Box::new(raydium::InitializeKeys {
        creator: a.pool_payer.key(),
        amm_config: a.amm_config.key(),
        authority: a.raydium_authority.key(),
        pool_state: a.pool_state.key(),
        token_0_mint: m0,
        token_1_mint: m1,
        lp_mint: a.lp_mint.key(),
        creator_token_0: c0,
        creator_token_1: c1,
        creator_lp_token: a.payer_lp.key(),
        token_0_vault: a.token_0_vault.key(),
        token_1_vault: a.token_1_vault.key(),
        create_pool_fee: a.create_pool_fee.key(),
        observation_state: a.observation_state.key(),
        token_program: token::ID,
        token_0_program: p0,
        token_1_program: p1,
        associated_token_program: associated_token::ID,
        system_program: anchor_lang::system_program::ID,
        rent: a.rent.key(),
    });
    let ix = raydium::initialize_ix(&keys, amt0, amt1, t as u64);
    let infos = vec![
        a.pool_payer.to_account_info(),
        a.amm_config.to_account_info(),
        a.raydium_authority.to_account_info(),
        a.pool_state.to_account_info(),
        a.wsol_mint.to_account_info(),
        a.coin_mint.to_account_info(),
        a.lp_mint.to_account_info(),
        a.payer_wsol.to_account_info(),
        a.payer_coin.to_account_info(),
        a.payer_lp.to_account_info(),
        a.token_0_vault.to_account_info(),
        a.token_1_vault.to_account_info(),
        a.create_pool_fee.to_account_info(),
        a.observation_state.to_account_info(),
        a.token_program.to_account_info(),
        a.coin_token_program.to_account_info(),
        a.associated_token_program.to_account_info(),
        a.system_program.to_account_info(),
        a.rent.to_account_info(),
        a.cpmm_program.to_account_info(),
    ];
    invoke_signed(&ix, &infos, &[payer_seeds, pool_state_seeds])?;
    Ok(())
}

fn token_amount(info: &AccountInfo<'_>) -> Result<u64> {
    let data = info.try_borrow_data()?;
    require!(data.len() >= 72, StirpsError::AccountMismatch);
    Ok(u64::from_le_bytes(data[64..72].try_into().unwrap()))
}

/// 6-7. Burn 100% of the LP pool_payer received (liquidity locked forever), then
///      close the helper ATAs back to pool_payer (the creator sweeps it later).
///      - payer_lp: freshly minted and fully burned, so always empty.
///      - payer_wsol: native, so closing always succeeds and unwraps donated WSOL.
///      - payer_coin: a public address anyone can donate dust to; closing a
///        non-native account with a balance reverts (NonNativeHasBalance) and
///        would brick open_pool forever, so it is closed only when empty.
#[inline(never)]
fn step_burn_lp_and_close(a: &OpenPool<'_>) -> Result<u64> {
    let launch_key = a.launch.key();
    let payer_bump = [a.launch.pool_payer_bump];
    let payer_seeds: &[&[u8]] = &[POOL_PAYER_SEED, launch_key.as_ref(), &payer_bump];

    let lp_amount = token_amount(&a.payer_lp.to_account_info())?;
    require!(lp_amount > 0, StirpsError::AccountMismatch);
    token::burn(
        CpiContext::new(
            a.token_program.key(),
            token::Burn {
                mint: a.lp_mint.to_account_info(),
                from: a.payer_lp.to_account_info(),
                authority: a.pool_payer.to_account_info(),
            },
        )
        .with_signer(&[payer_seeds]),
        lp_amount,
    )?;

    let payer_coin_remaining = token_amount(&a.payer_coin.to_account_info())?;
    for account in [a.payer_lp.to_account_info(), a.payer_wsol.to_account_info()] {
        token::close_account(
            CpiContext::new(
                a.token_program.key(),
                token::CloseAccount {
                    account,
                    destination: a.pool_payer.to_account_info(),
                    authority: a.pool_payer.to_account_info(),
                },
            )
            .with_signer(&[payer_seeds]),
        )?;
    }
    if payer_coin_remaining == 0 {
        token_interface::close_account(
            CpiContext::new(
                a.coin_token_program.key(),
                token_interface::CloseAccount {
                    account: a.payer_coin.to_account_info(),
                    destination: a.pool_payer.to_account_info(),
                    authority: a.pool_payer.to_account_info(),
                },
            )
            .with_signer(&[payer_seeds]),
        )?;
    }
    Ok(lp_amount)
}
