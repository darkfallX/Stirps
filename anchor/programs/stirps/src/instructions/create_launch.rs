use anchor_lang::prelude::*;
use anchor_spl::token_2022;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};
use stirps_core::{mint::check_launch_mint, split};

use crate::constants::*;
use crate::error::{CoreResultExt, StirpsError};
use crate::state::{Launch, LaunchParams, LaunchState};
use crate::util::{now, sol_transfer};

#[derive(Accounts)]
#[instruction(params: LaunchParams)]
pub struct CreateLaunch<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        init,
        payer = creator,
        space = 8 + Launch::INIT_SPACE,
        seeds = [LAUNCH_SEED, creator.key().as_ref(), &params.launch_id.to_le_bytes()],
        bump
    )]
    pub launch: Box<Account<'info, Launch>>,

    #[account(mint::token_program = coin_token_program)]
    pub coin_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        mut,
        token::mint = coin_mint,
        token::authority = creator,
        token::token_program = coin_token_program
    )]
    pub creator_coin_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init,
        payer = creator,
        seeds = [SALE_VAULT_SEED, launch.key().as_ref()],
        bump,
        token::mint = coin_mint,
        token::authority = launch,
        token::token_program = coin_token_program
    )]
    pub sale_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    /// Data-less PDA that holds buyers' SOL.
    #[account(mut, seeds = [SOL_VAULT_SEED, launch.key().as_ref()], bump)]
    pub sol_vault: SystemAccount<'info>,

    /// Data-less PDA that becomes Raydium's pool creator and pays its fee and rent.
    #[account(mut, seeds = [POOL_PAYER_SEED, launch.key().as_ref()], bump)]
    pub pool_payer: SystemAccount<'info>,

    /// CHECK: Stirps PDA later passed to Raydium as `pool_state` (signed by
    /// this program). Only its bump is recorded here.
    #[account(seeds = [POOL_STATE_SEED, launch.key().as_ref()], bump)]
    pub pool_state: UncheckedAccount<'info>,

    pub coin_token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn create_launch(ctx: Context<CreateLaunch>, params: LaunchParams) -> Result<()> {
    let p = params;
    let t = now()?;

    // Parameters.
    split::validate_params(p.per_phone_cap, p.price_num, p.price_den).core()?;
    require!(p.coins_for_sale > 0, StirpsError::InvalidParams);
    require!(
        p.per_phone_cap <= p.coins_for_sale,
        StirpsError::InvalidParams
    );
    require!(
        p.pool_share_bps >= 1 && p.pool_share_bps as u64 <= split::BPS,
        StirpsError::InvalidPoolShare
    );
    require!(
        p.tge_unlock_bps as u64 <= split::BPS,
        StirpsError::InvalidVesting
    );
    require!(p.vesting_duration_secs >= 0, StirpsError::InvalidVesting);
    require!(
        p.window_end > p.window_start && p.window_end > t,
        StirpsError::InvalidWindow
    );
    require!(p.pool_coins > 0, StirpsError::PoolReserveTooSmall);
    require!(
        p.pool_coins >= split::min_pool_coin_reserve(p.coins_for_sale, p.pool_share_bps),
        StirpsError::PoolReserveTooSmall
    );
    require!(
        p.pool_reserve_lamports >= MIN_POOL_RESERVE_LAMPORTS,
        StirpsError::PoolLamportReserveTooSmall
    );
    let total_coins = p
        .coins_for_sale
        .checked_add(p.pool_coins)
        .ok_or(StirpsError::Overflow)?;

    // The coin's rules must be fixed: no mint or freeze authority, metadata-only extensions.
    let coin_info = ctx.accounts.coin_mint.to_account_info();
    let is_token_2022 = *coin_info.owner == token_2022::ID;
    check_launch_mint(is_token_2022, &coin_info.try_borrow_data()?).core()?;

    // Record the launch.
    let launch = &mut ctx.accounts.launch;
    launch.creator = ctx.accounts.creator.key();
    launch.launch_id = p.launch_id;
    launch.coin_mint = ctx.accounts.coin_mint.key();
    launch.coin_token_program = ctx.accounts.coin_token_program.key();
    launch.coin_decimals = ctx.accounts.coin_mint.decimals;
    launch.coins_for_sale = p.coins_for_sale;
    launch.pool_coins = p.pool_coins;
    launch.price_num = p.price_num;
    launch.price_den = p.price_den;
    launch.per_phone_cap = p.per_phone_cap;
    launch.window_start = p.window_start;
    launch.window_end = p.window_end;
    launch.min_raise_lamports = p.min_raise_lamports;
    launch.pool_share_bps = p.pool_share_bps;
    launch.tge_unlock_bps = p.tge_unlock_bps;
    launch.vesting_duration_secs = p.vesting_duration_secs;
    launch.unsold_policy = p.unsold_policy;
    launch.pool_reserve_lamports = p.pool_reserve_lamports;
    launch.state = LaunchState::Live;
    launch.bump = ctx.bumps.launch;
    launch.sale_vault_bump = ctx.bumps.sale_vault;
    launch.sol_vault_bump = ctx.bumps.sol_vault;
    launch.pool_payer_bump = ctx.bumps.pool_payer;
    launch.pool_state_bump = ctx.bumps.pool_state;
    launch.pool_state = ctx.accounts.pool_state.key();

    // Fund the sale vault with the sale coins and the pool reserve, atomically.
    token_interface::transfer_checked(
        CpiContext::new(
            ctx.accounts.coin_token_program.key(),
            TransferChecked {
                from: ctx.accounts.creator_coin_account.to_account_info(),
                mint: ctx.accounts.coin_mint.to_account_info(),
                to: ctx.accounts.sale_vault.to_account_info(),
                authority: ctx.accounts.creator.to_account_info(),
            },
        ),
        total_coins,
        ctx.accounts.coin_mint.decimals,
    )?;
    ctx.accounts.sale_vault.reload()?;
    require!(
        ctx.accounts.sale_vault.amount == total_coins,
        StirpsError::AccountMismatch
    );

    // Pre-fund Raydium's fee and rent, and make the SOL vault rent-exempt so
    // any deposit size (and full payouts later) keep it valid.
    let system = ctx.accounts.system_program.to_account_info();
    let creator = ctx.accounts.creator.to_account_info();
    sol_transfer(
        &system,
        &creator,
        &ctx.accounts.pool_payer.to_account_info(),
        p.pool_reserve_lamports,
        &[],
    )?;
    let vault_min = Rent::get()?.minimum_balance(0);
    let vault_has = ctx.accounts.sol_vault.lamports();
    sol_transfer(
        &system,
        &creator,
        &ctx.accounts.sol_vault.to_account_info(),
        vault_min.saturating_sub(vault_has),
        &[],
    )?;
    Ok(())
}
