//! Stirps: a launchpad where a coin's first sale belongs to real people.
//! One equal share per Seeker phone (SGT), one fixed price, then a Raydium
//! CPMM pool opened by the program with its LP burned.
//!
//! Builds:
//! - default (mainnet): commits prove the phone by reading the SGT on chain
//!   (`commit_direct`). No pass code is compiled in.
//! - `--features devnet`: devnet Raydium addresses, plus `commit_with_pass`
//!   (server-signed Seeker pass, or a loudly labelled Judge pass).
//!
//! All split, cost, refund, vesting, SGT and pass logic lives in
//! `stirps-core` (pure, tested natively).

use anchor_lang::prelude::*;

pub mod constants;
pub mod error;
pub mod instructions;
mod layout_fixtures;
pub mod raydium;
pub mod state;
pub mod util;

use instructions::*;
use state::LaunchParams;

declare_id!("muLcbAs1ruk4S1UE8quDTQ2GY4SckAqof62XSzP5Umy");

#[program]
pub mod stirps {
    use super::*;

    pub fn initialize_config(ctx: Context<InitializeConfig>, pass_signer: Pubkey) -> Result<()> {
        instructions::config::initialize_config(ctx, pass_signer)
    }

    pub fn update_pass_signer(
        ctx: Context<UpdatePassSigner>,
        new_pass_signer: Pubkey,
    ) -> Result<()> {
        instructions::config::update_pass_signer(ctx, new_pass_signer)
    }

    pub fn create_launch(ctx: Context<CreateLaunch>, params: LaunchParams) -> Result<()> {
        instructions::create_launch::create_launch(ctx, params)
    }

    pub fn commit_direct(ctx: Context<CommitDirect>, level: u8) -> Result<()> {
        instructions::commit::commit_direct(ctx, level)
    }

    #[cfg(feature = "devnet")]
    pub fn commit_with_pass(
        ctx: Context<CommitWithPass>,
        level: u8,
        sgt_mint: Pubkey,
        expiry: i64,
        is_judge_pass: bool,
    ) -> Result<()> {
        instructions::commit::pass::commit_with_pass(ctx, level, sgt_mint, expiry, is_judge_pass)
    }

    pub fn close_window(ctx: Context<CloseWindow>) -> Result<()> {
        instructions::close_window::close_window(ctx)
    }

    pub fn fail_stuck_launch(ctx: Context<FailStuckLaunch>) -> Result<()> {
        instructions::close_window::fail_stuck_launch(ctx)
    }

    pub fn open_pool(ctx: Context<OpenPool>) -> Result<()> {
        instructions::open_pool::open_pool(ctx)
    }

    pub fn claim_excess_refund(ctx: Context<ClaimExcessRefund>) -> Result<()> {
        instructions::claims::claim_excess_refund(ctx)
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        instructions::claims::claim(ctx)
    }

    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        instructions::claims::refund(ctx)
    }

    pub fn reclaim_failed(ctx: Context<ReclaimFailed>) -> Result<()> {
        instructions::claims::reclaim_failed(ctx)
    }

    pub fn close_commit(ctx: Context<CloseCommit>) -> Result<()> {
        instructions::claims::close_commit(ctx)
    }

    pub fn claim_creator_proceeds(ctx: Context<ClaimCreatorProceeds>) -> Result<()> {
        instructions::claims::claim_creator_proceeds(ctx)
    }
}
