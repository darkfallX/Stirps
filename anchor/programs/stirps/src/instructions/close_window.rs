use anchor_lang::prelude::*;
use stirps_core::split;

use crate::constants::*;
use crate::error::{CoreResultExt, StirpsError};
use crate::state::{Launch, LaunchState};
use crate::util::now;

#[event]
pub struct WindowClosed {
    pub launch: Pubkey,
    pub failed: bool,
    pub oversubscribed: bool,
    pub cap_star: u64,
    pub total_allocated_coins: u64,
    pub total_raised_lamports: u64,
    pub participants: u32,
}

#[derive(Accounts)]
pub struct CloseWindow<'info> {
    #[account(
        mut,
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump
    )]
    pub launch: Box<Account<'info, Launch>>,
}

/// Permissionless once the window has ended. Works out the equal split.
pub fn close_window(ctx: Context<CloseWindow>) -> Result<()> {
    let launch_key = ctx.accounts.launch.key();
    let l = &mut ctx.accounts.launch;
    require!(l.state == LaunchState::Live, StirpsError::WrongState);
    require!(now()? >= l.window_end, StirpsError::WindowNotEnded);

    // Defence in depth: the running total must equal the bucket formula.
    let deposited = split::total_deposited_lamports(
        l.per_phone_cap,
        &l.commit_buckets,
        l.price_num,
        l.price_den,
    )
    .core()?;
    require!(
        deposited == l.total_deposited_lamports,
        StirpsError::Overflow
    );

    let o = split::compute_split(l.per_phone_cap, l.coins_for_sale, &l.commit_buckets).core()?;
    let raised = split::total_raised_lamports(
        l.per_phone_cap,
        &l.commit_buckets,
        &o,
        l.price_num,
        l.price_den,
    )
    .core()?;
    let plan = split::pool_plan(
        &o,
        raised,
        l.pool_share_bps,
        l.pool_coins,
        l.price_num,
        l.price_den,
    )
    .core()?;

    l.oversubscribed = o.oversubscribed;
    l.boundary = o.boundary;
    l.cap_star = o.cap_star;
    l.total_allocated_coins = o.allocated;
    l.leftover_coins = o.leftover;
    l.total_raised_lamports = raised;
    l.pool_sol_lamports = plan.pool_sol;
    l.creator_sol_lamports = plan.creator_sol;
    l.pool_coin_amount = plan.pool_coins;
    l.unsold_coins = plan.unsold_coins;

    // Fail (full refunds) if nobody came, the minimum raise wasn't met, or
    // the pool would be too small for Raydium to open. Never get stuck.
    let failed = l.total_participants == 0 || raised < l.min_raise_lamports || !plan.viable;
    l.state = if failed {
        LaunchState::Failed
    } else {
        LaunchState::Closed
    };

    emit!(WindowClosed {
        launch: launch_key,
        failed,
        oversubscribed: o.oversubscribed,
        cap_star: o.cap_star,
        total_allocated_coins: o.allocated,
        total_raised_lamports: raised,
        participants: l.total_participants,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct FailStuckLaunch<'info> {
    #[account(
        mut,
        seeds = [LAUNCH_SEED, launch.creator.as_ref(), &launch.launch_id.to_le_bytes()],
        bump = launch.bump
    )]
    pub launch: Box<Account<'info, Launch>>,
}

/// Permissionless escape hatch: a launch that closed but never got its pool
/// opened within `OPEN_POOL_GRACE_SECS` becomes `Failed` (full refunds).
pub fn fail_stuck_launch(ctx: Context<FailStuckLaunch>) -> Result<()> {
    let l = &mut ctx.accounts.launch;
    require!(l.state == LaunchState::Closed, StirpsError::WrongState);
    let deadline = l
        .window_end
        .checked_add(OPEN_POOL_GRACE_SECS)
        .ok_or(StirpsError::Overflow)?;
    require!(now()? >= deadline, StirpsError::WindowNotEnded);
    l.state = LaunchState::Failed;
    Ok(())
}
