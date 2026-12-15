//! Raydium CPMM `initialize` (v1) as a raw CPI.
//!
//! Every value here was verified on 2026-12-13 against
//! `raydium-io/raydium-cp-swap@master` source and on-chain accounts.
//! We pin the program id, the amm_config (index 0)
//! and the fee receiver per cluster, so no fake AMM, config or fee account
//! can be substituted. Raydium itself checks its own PDAs (authority, lp
//! mint, vaults, observation) with seeds constraints.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};

#[cfg(not(feature = "devnet"))]
mod ids {
    use super::*;
    pub const CPMM_PROGRAM: Pubkey = pubkey!("CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C");
    pub const AMM_CONFIG: Pubkey = pubkey!("D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2");
    pub const CREATE_POOL_FEE: Pubkey = pubkey!("DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8");
}

#[cfg(feature = "devnet")]
mod ids {
    use super::*;
    pub const CPMM_PROGRAM: Pubkey = pubkey!("DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb");
    pub const AMM_CONFIG: Pubkey = pubkey!("5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy");
    pub const CREATE_POOL_FEE: Pubkey = pubkey!("3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy");
}

pub use ids::{AMM_CONFIG, CPMM_PROGRAM, CREATE_POOL_FEE};

/// `sha256("global:initialize")[..8]`.
pub const INITIALIZE_DISCRIMINATOR: [u8; 8] = [175, 175, 109, 31, 13, 152, 155, 237];

/// Accounts for `initialize`, already ordered so `token_0_mint < token_1_mint`.
pub struct InitializeKeys {
    pub creator: Pubkey,
    pub amm_config: Pubkey,
    pub authority: Pubkey,
    pub pool_state: Pubkey,
    pub token_0_mint: Pubkey,
    pub token_1_mint: Pubkey,
    pub lp_mint: Pubkey,
    pub creator_token_0: Pubkey,
    pub creator_token_1: Pubkey,
    pub creator_lp_token: Pubkey,
    pub token_0_vault: Pubkey,
    pub token_1_vault: Pubkey,
    pub create_pool_fee: Pubkey,
    pub observation_state: Pubkey,
    pub token_program: Pubkey,
    pub token_0_program: Pubkey,
    pub token_1_program: Pubkey,
    pub associated_token_program: Pubkey,
    pub system_program: Pubkey,
    pub rent: Pubkey,
}

/// Builds the 20-account `initialize` instruction in Raydium's exact order.
/// `creator` and `pool_state` are signers (both are Stirps PDAs signed with
/// `invoke_signed`).
pub fn initialize_ix(
    k: &InitializeKeys,
    init_amount_0: u64,
    init_amount_1: u64,
    open_time: u64,
) -> Instruction {
    let mut data = Vec::with_capacity(8 + 24);
    data.extend_from_slice(&INITIALIZE_DISCRIMINATOR);
    data.extend_from_slice(&init_amount_0.to_le_bytes());
    data.extend_from_slice(&init_amount_1.to_le_bytes());
    data.extend_from_slice(&open_time.to_le_bytes());

    let accounts = vec![
        AccountMeta::new(k.creator, true),
        AccountMeta::new_readonly(k.amm_config, false),
        AccountMeta::new_readonly(k.authority, false),
        AccountMeta::new(k.pool_state, true),
        AccountMeta::new_readonly(k.token_0_mint, false),
        AccountMeta::new_readonly(k.token_1_mint, false),
        AccountMeta::new(k.lp_mint, false),
        AccountMeta::new(k.creator_token_0, false),
        AccountMeta::new(k.creator_token_1, false),
        AccountMeta::new(k.creator_lp_token, false),
        AccountMeta::new(k.token_0_vault, false),
        AccountMeta::new(k.token_1_vault, false),
        AccountMeta::new(k.create_pool_fee, false),
        AccountMeta::new(k.observation_state, false),
        AccountMeta::new_readonly(k.token_program, false),
        AccountMeta::new_readonly(k.token_0_program, false),
        AccountMeta::new_readonly(k.token_1_program, false),
        AccountMeta::new_readonly(k.associated_token_program, false),
        AccountMeta::new_readonly(k.system_program, false),
        AccountMeta::new_readonly(k.rent, false),
    ];
    Instruction {
        program_id: CPMM_PROGRAM,
        accounts,
        data,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys() -> InitializeKeys {
        let k = |n: u8| Pubkey::new_from_array([n; 32]);
        InitializeKeys {
            creator: k(1),
            amm_config: k(2),
            authority: k(3),
            pool_state: k(4),
            token_0_mint: k(5),
            token_1_mint: k(6),
            lp_mint: k(7),
            creator_token_0: k(8),
            creator_token_1: k(9),
            creator_lp_token: k(10),
            token_0_vault: k(11),
            token_1_vault: k(12),
            create_pool_fee: k(13),
            observation_state: k(14),
            token_program: k(15),
            token_0_program: k(16),
            token_1_program: k(17),
            associated_token_program: k(18),
            system_program: k(19),
            rent: k(20),
        }
    }

    #[test]
    fn discriminator_is_sha256_of_global_initialize() {
        // Independently computed: sha256("global:initialize")[..8] = afaf6d1f0d989bed.
        assert_eq!(
            INITIALIZE_DISCRIMINATOR,
            [0xaf, 0xaf, 0x6d, 0x1f, 0x0d, 0x98, 0x9b, 0xed]
        );
    }

    #[test]
    fn instruction_data_and_account_order() {
        let ix = initialize_ix(&keys(), 11, 22, 33);
        assert_eq!(ix.program_id, CPMM_PROGRAM);
        assert_eq!(ix.data.len(), 32);
        assert_eq!(&ix.data[..8], &INITIALIZE_DISCRIMINATOR);
        assert_eq!(&ix.data[8..16], &11u64.to_le_bytes());
        assert_eq!(&ix.data[16..24], &22u64.to_le_bytes());
        assert_eq!(&ix.data[24..32], &33u64.to_le_bytes());
        assert_eq!(ix.accounts.len(), 20);
        for (i, m) in ix.accounts.iter().enumerate() {
            assert_eq!(
                m.pubkey,
                Pubkey::new_from_array([(i + 1) as u8; 32]),
                "slot {i}"
            );
        }
        let signers: Vec<usize> = ix
            .accounts
            .iter()
            .enumerate()
            .filter(|(_, m)| m.is_signer)
            .map(|(i, _)| i)
            .collect();
        assert_eq!(signers, vec![0, 3], "creator and pool_state sign");
        let writable: Vec<usize> = ix
            .accounts
            .iter()
            .enumerate()
            .filter(|(_, m)| m.is_writable)
            .map(|(i, _)| i)
            .collect();
        assert_eq!(writable, vec![0, 3, 6, 7, 8, 9, 10, 11, 12, 13]);
    }

    #[test]
    fn pinned_ids_match_verified_strings() {
        #[cfg(not(feature = "devnet"))]
        {
            assert_eq!(
                CPMM_PROGRAM.to_string(),
                "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C"
            );
            assert_eq!(
                AMM_CONFIG.to_string(),
                "D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2"
            );
            assert_eq!(
                CREATE_POOL_FEE.to_string(),
                "DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8"
            );
        }
        #[cfg(feature = "devnet")]
        {
            assert_eq!(
                CPMM_PROGRAM.to_string(),
                "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb"
            );
            assert_eq!(
                AMM_CONFIG.to_string(),
                "5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy"
            );
            assert_eq!(
                CREATE_POOL_FEE.to_string(),
                "3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy"
            );
        }
    }
}
