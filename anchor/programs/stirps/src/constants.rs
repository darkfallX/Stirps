use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const LAUNCH_SEED: &[u8] = b"launch";
pub const SALE_VAULT_SEED: &[u8] = b"sale_vault";
pub const SOL_VAULT_SEED: &[u8] = b"sol_vault";
pub const POOL_PAYER_SEED: &[u8] = b"pool_payer";
pub const POOL_STATE_SEED: &[u8] = b"pool_state";
pub const COMMIT_SEED: &[u8] = b"commit";

/// Minimum lamports the creator pre-funds to `pool_payer`.
///
/// Measured from Raydium CPMM's source (2026-12-13): 0.15 SOL create-pool fee
/// plus rent for pool_state (637 B), observation (~4.1 KB), lp_mint, two
/// vaults, the LP ATA, and pool_payer's own WSOL and coin ATAs, about
/// 0.197 SOL in total. When unsold coins return to the creator, open_pool
/// may also create the creator's coin ATA (~0.00207 SOL incl. Token-2022
/// ImmutableOwner), about 0.199 SOL at peak. 0.22 SOL still leaves ~0.02 SOL
/// of margin. (pool_payer's WSOL/coin/LP ATA rent is returned when closed.)
pub const MIN_POOL_RESERVE_LAMPORTS: u64 = 220_000_000;

/// If nobody opens the pool this long after the window ends (for example
/// Raydium refuses pool creation), anyone may fail the launch so buyers get
/// refunds and the creator gets the coins back. `open_pool` is permissionless,
/// so any buyer who wants the pool can open it first.
pub const OPEN_POOL_GRACE_SECS: i64 = 3 * 24 * 60 * 60;

/// Wrapped SOL mint.
pub const NATIVE_MINT: Pubkey = pubkey!("So11111111111111111111111111111111111111112");

/// Cluster tag signed into devnet passes (`stirps_core::pass::CLUSTER_DEVNET`).
#[cfg(feature = "devnet")]
pub const PASS_CLUSTER: u8 = stirps_core::pass::CLUSTER_DEVNET;
