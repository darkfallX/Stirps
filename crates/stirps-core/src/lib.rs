//! Pure logic for the Stirps launch program.
//!
//! Everything here is `no_std`, allocation-free and dependency-free, so the
//! on-chain Anchor program uses it unchanged and it is tested natively.
//!
//! - [`split`]: the 10-level equal split (water-filling), costs and refunds.
//! - [`pass`]: the devnet Seeker / Judge pass message and Ed25519 instruction check.
//! - [`sgt`]: the Seeker Genesis Token mint and token-account checks.
#![cfg_attr(not(test), no_std)]
#![forbid(unsafe_code)]
// `%` is kept over `is_multiple_of` so the crate builds on older SBF
// toolchains (platform-tools Rust versions lag the host compiler).
#![allow(clippy::manual_is_multiple_of)]

pub mod mint;
pub mod pass;
pub mod sgt;
pub mod split;
