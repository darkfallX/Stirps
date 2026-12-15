use anchor_lang::prelude::*;
use stirps_core::split::LEVELS;

/// Program-wide settings.
#[account]
#[derive(InitSpace)]
pub struct Config {
    /// May rotate the pass signer.
    pub admin: Pubkey,
    /// Ed25519 key whose devnet passes `commit_with_pass` accepts.
    /// Unused by the mainnet build.
    pub pass_signer: Pubkey,
    pub bump: u8,
}

/// What happens to coins nobody bought.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum UnsoldPolicy {
    ReturnToCreator,
    Burn,
}

/// Life cycle of a launch.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum LaunchState {
    /// Accepting commits during the window.
    Live,
    /// Window closed, split computed, raise met; waiting for `open_pool`.
    Closed,
    /// Pool open; claims and creator proceeds available.
    PoolOpen,
    /// Raise not met (or pool too small): everyone is refunded.
    Failed,
}

/// How a commit proved it came from one Seeker phone.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum PassKind {
    /// The program read the SGT mint and token account on chain (mainnet).
    DirectSgt,
    /// Devnet: server checked the SGT on mainnet and signed a pass.
    DevnetSeekerPass,
    /// Devnet: one-time judge code, seeded by a pseudo-mint. Not a Seeker.
    DevnetJudgePass,
}

/// Parameters chosen by the project at `create_launch`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct LaunchParams {
    pub launch_id: u64,
    /// Coin base units sold to phones.
    pub coins_for_sale: u64,
    /// Coin base units reserved for the pool (>= the amount a full sale needs).
    pub pool_coins: u64,
    /// Price: `price_num / price_den` lamports per coin base unit.
    pub price_num: u64,
    pub price_den: u64,
    /// Max coin base units per phone; commits are tenths of this.
    pub per_phone_cap: u64,
    pub window_start: i64,
    pub window_end: i64,
    pub min_raise_lamports: u64,
    /// Share of the raise that goes into the pool, in basis points.
    pub pool_share_bps: u16,
    /// Share of each buyer's coins unlocked at open, in basis points.
    pub tge_unlock_bps: u16,
    /// Linear unlock of the rest, in seconds (0 = all at open).
    pub vesting_duration_secs: i64,
    pub unsold_policy: UnsoldPolicy,
    /// Lamports the creator pre-funds to `pool_payer` for Raydium's fee and rent.
    pub pool_reserve_lamports: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Launch {
    pub creator: Pubkey,
    pub launch_id: u64,
    pub coin_mint: Pubkey,
    pub coin_token_program: Pubkey,
    pub coin_decimals: u8,

    pub coins_for_sale: u64,
    pub pool_coins: u64,
    pub price_num: u64,
    pub price_den: u64,
    pub per_phone_cap: u64,
    pub window_start: i64,
    pub window_end: i64,
    pub min_raise_lamports: u64,
    pub pool_share_bps: u16,
    pub tge_unlock_bps: u16,
    pub vesting_duration_secs: i64,
    pub unsold_policy: UnsoldPolicy,
    pub pool_reserve_lamports: u64,

    // Live totals.
    pub commit_buckets: [u32; LEVELS],
    pub total_participants: u32,
    pub total_deposited_lamports: u64,

    // Outcome (set by close_window).
    pub oversubscribed: bool,
    pub boundary: u8,
    pub cap_star: u64,
    pub total_allocated_coins: u64,
    pub leftover_coins: u64,
    pub total_raised_lamports: u64,
    pub pool_sol_lamports: u64,
    pub creator_sol_lamports: u64,
    pub pool_coin_amount: u64,
    pub unsold_coins: u64,

    pub state: LaunchState,
    pub creator_sol_claimed: bool,
    pub creator_reclaimed_failed: bool,

    // Pool (set by open_pool).
    pub pool_opened_at: i64,
    pub pool_state: Pubkey,
    pub lp_mint: Pubkey,
    pub lp_burn_amount: u64,

    pub bump: u8,
    pub sale_vault_bump: u8,
    pub sol_vault_bump: u8,
    pub pool_payer_bump: u8,
    pub pool_state_bump: u8,
}

/// One per SGT (or judge pseudo-mint) per launch. Its existence is what
/// refuses a second commit from the same phone.
#[account]
#[derive(InitSpace)]
pub struct CommitRecord {
    pub launch: Pubkey,
    pub buyer: Pubkey,
    pub sgt_mint: Pubkey,
    pub level: u8,
    pub deposit_lamports: u64,
    pub pass_kind: PassKind,
    pub tokens_claimed: u64,
    /// True once the post-split excess refund has been paid.
    pub refund_claimed: bool,
    /// Total lamports ever returned to this buyer. A failed-launch refund pays
    /// `deposit - refunded_lamports`, so nothing is paid twice.
    pub refunded_lamports: u64,
    pub bump: u8,
}
