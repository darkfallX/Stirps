//! Safety checks for a launch coin's mint, over raw account bytes.
//!
//! A fair launch needs a coin whose rules can't change under the buyers:
//! - **no mint authority**: the supply is fixed, nobody can print more and dump;
//! - **no freeze authority**: nobody can freeze the sale vault, the pool or a buyer;
//! - for Token-2022, **only metadata extensions** (`MetadataPointer`,
//!   `TokenMetadata`). A transfer fee would make vault accounting wrong, a
//!   permanent delegate could drain the vaults, a transfer hook could block
//!   claims, and other extensions are not accepted by Raydium CPMM.

const MINT_LEN: usize = 82;
const MINT_AUTHORITY_TAG: core::ops::Range<usize> = 0..4;
const IS_INITIALIZED_OFFSET: usize = 45;
const FREEZE_AUTHORITY_TAG: core::ops::Range<usize> = 46..50;
const ACCOUNT_TYPE_OFFSET: usize = 165;
const EXTENSIONS_OFFSET: usize = 166;
const ACCOUNT_TYPE_MINT: u8 = 1;

const EXT_UNINITIALIZED: u16 = 0;
const EXT_METADATA_POINTER: u16 = 18;
const EXT_TOKEN_METADATA: u16 = 19;

/// Why a launch coin was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MintError {
    /// Too short or not a mint.
    NotAMint,
    /// The mint is not initialized.
    NotInitialized,
    /// A mint authority is set (supply is not fixed).
    HasMintAuthority,
    /// A freeze authority is set.
    HasFreezeAuthority,
    /// A Token-2022 extension other than metadata is present.
    ExtensionNotAllowed,
    /// The extension list is malformed.
    Malformed,
}

/// Checks a launch coin mint. `is_token_2022` says which program owns it
/// (classic SPL Token mints have no extensions).
pub fn check_launch_mint(is_token_2022: bool, data: &[u8]) -> Result<(), MintError> {
    if data.len() < MINT_LEN {
        return Err(MintError::NotAMint);
    }
    if data[IS_INITIALIZED_OFFSET] != 1 {
        return Err(MintError::NotInitialized);
    }
    if data[MINT_AUTHORITY_TAG] != [0, 0, 0, 0] {
        return Err(MintError::HasMintAuthority);
    }
    if data[FREEZE_AUTHORITY_TAG] != [0, 0, 0, 0] {
        return Err(MintError::HasFreezeAuthority);
    }
    if data.len() == MINT_LEN {
        return Ok(());
    }
    if !is_token_2022 {
        return Err(MintError::NotAMint);
    }
    if data.len() < EXTENSIONS_OFFSET || data[ACCOUNT_TYPE_OFFSET] != ACCOUNT_TYPE_MINT {
        return Err(MintError::NotAMint);
    }
    let mut at = EXTENSIONS_OFFSET;
    while at + 4 <= data.len() {
        let ext_type = u16::from_le_bytes([data[at], data[at + 1]]);
        let len = u16::from_le_bytes([data[at + 2], data[at + 3]]) as usize;
        if ext_type == EXT_UNINITIALIZED {
            break;
        }
        let end = at + 4 + len;
        if end > data.len() {
            return Err(MintError::Malformed);
        }
        if ext_type != EXT_METADATA_POINTER && ext_type != EXT_TOKEN_METADATA {
            return Err(MintError::ExtensionNotAllowed);
        }
        at = end;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn classic_mint(mint_auth: bool, freeze_auth: bool) -> [u8; 82] {
        let mut d = [0u8; 82];
        if mint_auth {
            d[0] = 1;
        }
        d[36..44].copy_from_slice(&1_000_000u64.to_le_bytes());
        d[44] = 6;
        d[45] = 1;
        if freeze_auth {
            d[46] = 1;
        }
        d
    }

    fn t22_mint(exts: &[(u16, usize)]) -> Vec<u8> {
        let mut d = classic_mint(false, false).to_vec();
        d.resize(165, 0);
        d.push(ACCOUNT_TYPE_MINT);
        for &(t, l) in exts {
            d.extend_from_slice(&t.to_le_bytes());
            d.extend_from_slice(&(l as u16).to_le_bytes());
            d.extend(core::iter::repeat_n(7u8, l));
        }
        d
    }

    #[test]
    fn fixed_supply_classic_mint_passes() {
        assert_eq!(
            check_launch_mint(false, &classic_mint(false, false)),
            Ok(())
        );
        assert_eq!(check_launch_mint(true, &classic_mint(false, false)), Ok(()));
    }

    #[test]
    fn authorities_are_refused() {
        assert_eq!(
            check_launch_mint(false, &classic_mint(true, false)),
            Err(MintError::HasMintAuthority)
        );
        assert_eq!(
            check_launch_mint(false, &classic_mint(false, true)),
            Err(MintError::HasFreezeAuthority)
        );
        let mut uninit = classic_mint(false, false);
        uninit[45] = 0;
        assert_eq!(
            check_launch_mint(false, &uninit),
            Err(MintError::NotInitialized)
        );
    }

    #[test]
    fn token2022_metadata_only_passes() {
        assert_eq!(
            check_launch_mint(true, &t22_mint(&[(18, 64), (19, 90)])),
            Ok(())
        );
        assert_eq!(check_launch_mint(true, &t22_mint(&[])), Ok(()));
    }

    #[test]
    fn risky_token2022_extensions_are_refused() {
        // 1 TransferFeeConfig, 3 MintCloseAuthority, 12 PermanentDelegate,
        // 14 TransferHook, 9 NonTransferable, 6 DefaultAccountState, 21 TokenGroup.
        for t in [1u16, 3, 6, 9, 12, 14, 21, 25, 26] {
            assert_eq!(
                check_launch_mint(true, &t22_mint(&[(18, 64), (t, 32)])),
                Err(MintError::ExtensionNotAllowed),
                "type {t}"
            );
        }
    }

    #[test]
    fn extensions_on_classic_or_malformed_are_refused() {
        assert_eq!(
            check_launch_mint(false, &t22_mint(&[(18, 64)])),
            Err(MintError::NotAMint)
        );
        let mut bad = t22_mint(&[(18, 64)]);
        bad.truncate(bad.len() - 10);
        assert_eq!(check_launch_mint(true, &bad), Err(MintError::Malformed));
        assert_eq!(
            check_launch_mint(true, &[0u8; 40]),
            Err(MintError::NotAMint)
        );
    }
}
