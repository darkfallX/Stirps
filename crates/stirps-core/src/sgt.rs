//! Seeker Genesis Token (SGT) checks over raw account bytes.
//!
//! The mint check mirrors Solana Mobile's official decoder
//! (`@solana-mobile/skr-genesis-token`, `decodeSeekerGenesisTokenMint`):
//! the mint is owned by Token-2022, is a mint, has a `TokenGroupMember`
//! extension whose group is the SGT group, and a `MetadataPointer` extension
//! pointing at the SGT group. Group membership can't be forged: Token-2022
//! only lets the group's update authority add members.
//!
//! The token-account check proves the buyer holds that SGT right now.
//! Real SGT token accounts are **frozen** (Solana Mobile holds the freeze
//! authority so the token can't be sent away), so `Frozen` is accepted.

/// SGT group mint, which is also every SGT's metadata address:
/// `GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te`.
pub const SGT_GROUP: [u8; 32] = [
    229, 137, 146, 109, 23, 152, 26, 31, 136, 119, 7, 228, 137, 6, 132, 142, 152, 25, 67, 254, 129,
    81, 147, 154, 117, 43, 170, 115, 226, 16, 158, 233,
];

/// Token-2022 program: `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`.
pub const TOKEN_2022_PROGRAM: [u8; 32] = [
    6, 221, 246, 225, 238, 117, 143, 222, 24, 66, 93, 188, 228, 108, 205, 218, 182, 26, 252, 77,
    131, 185, 13, 39, 254, 189, 249, 40, 216, 161, 139, 252,
];

// Token-2022 layout (base mint 82 bytes / base account 165 bytes, padded to
// 165, then one account-type byte, then TLV extensions).
const BASE_LEN: usize = 165;
const ACCOUNT_TYPE_OFFSET: usize = 165;
const EXTENSIONS_OFFSET: usize = 166;
const ACCOUNT_TYPE_MINT: u8 = 1;
const ACCOUNT_TYPE_ACCOUNT: u8 = 2;
const MINT_IS_INITIALIZED_OFFSET: usize = 45;

const EXT_UNINITIALIZED: u16 = 0;
const EXT_METADATA_POINTER: u16 = 18;
const EXT_TOKEN_GROUP_MEMBER: u16 = 23;
const METADATA_POINTER_LEN: usize = 64;
const TOKEN_GROUP_MEMBER_LEN: usize = 72;

// Token account fields.
const ACCOUNT_MINT: core::ops::Range<usize> = 0..32;
const ACCOUNT_OWNER: core::ops::Range<usize> = 32..64;
const ACCOUNT_AMOUNT: core::ops::Range<usize> = 64..72;
const ACCOUNT_STATE_OFFSET: usize = 108;
const STATE_INITIALIZED: u8 = 1;
const STATE_FROZEN: u8 = 2;

/// Why an SGT check failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SgtError {
    /// The mint or token account is not owned by Token-2022.
    NotToken2022,
    /// Not a Token-2022 mint with extensions (too short or wrong account type).
    NotAMint,
    /// The mint is not initialized.
    MintNotInitialized,
    /// No `TokenGroupMember` pointing at the SGT group.
    NotInSgtGroup,
    /// No `MetadataPointer` pointing at the SGT group.
    WrongMetadataPointer,
    /// Not a Token-2022 token account.
    NotATokenAccount,
    /// The token account holds a different mint.
    WrongMint,
    /// The token account belongs to someone else.
    WrongOwner,
    /// The token account doesn't hold exactly one token.
    NotHeld,
    /// The token account is not initialized.
    AccountNotInitialized,
    /// The `TokenGroupMember.mint` field is not the mint being checked
    /// (member data copied from another SGT).
    MemberMintMismatch,
}

/// The SGT fields a check found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SgtMint {
    /// Position of this phone's SGT in the group.
    pub member_number: u64,
}

/// Checks that `mint_data`, the data of the account at address `expected_mint`
/// (owned by `owner_program`), is a Seeker Genesis Token mint. The
/// `TokenGroupMember.mint` field must equal `expected_mint`, so member data
/// can't be borrowed from another SGT.
pub fn check_sgt_mint(
    owner_program: &[u8; 32],
    expected_mint: &[u8; 32],
    mint_data: &[u8],
) -> Result<SgtMint, SgtError> {
    if owner_program != &TOKEN_2022_PROGRAM {
        return Err(SgtError::NotToken2022);
    }
    if mint_data.len() < EXTENSIONS_OFFSET || mint_data[ACCOUNT_TYPE_OFFSET] != ACCOUNT_TYPE_MINT {
        return Err(SgtError::NotAMint);
    }
    if mint_data[MINT_IS_INITIALIZED_OFFSET] != 1 {
        return Err(SgtError::MintNotInitialized);
    }

    let mut member_mint: Option<&[u8]> = None;
    let mut group: Option<&[u8]> = None;
    let mut member_number: Option<u64> = None;
    let mut metadata: Option<&[u8]> = None;
    let mut at = EXTENSIONS_OFFSET;
    while at + 4 <= mint_data.len() {
        let ext_type = u16::from_le_bytes([mint_data[at], mint_data[at + 1]]);
        let len = u16::from_le_bytes([mint_data[at + 2], mint_data[at + 3]]) as usize;
        let start = at + 4;
        let end = start + len;
        if ext_type == EXT_UNINITIALIZED || end > mint_data.len() {
            break;
        }
        if ext_type == EXT_METADATA_POINTER && len == METADATA_POINTER_LEN {
            metadata = Some(&mint_data[start + 32..start + 64]);
        } else if ext_type == EXT_TOKEN_GROUP_MEMBER && len == TOKEN_GROUP_MEMBER_LEN {
            member_mint = Some(&mint_data[start..start + 32]);
            group = Some(&mint_data[start + 32..start + 64]);
            let mut n = [0u8; 8];
            n.copy_from_slice(&mint_data[start + 64..start + 72]);
            member_number = Some(u64::from_le_bytes(n));
        }
        at = end;
    }

    match (member_mint, group, member_number) {
        (Some(mm), Some(g), Some(n)) if g == SGT_GROUP => {
            if mm != expected_mint {
                return Err(SgtError::MemberMintMismatch);
            }
            match metadata {
                Some(m) if m == SGT_GROUP => Ok(SgtMint { member_number: n }),
                _ => Err(SgtError::WrongMetadataPointer),
            }
        }
        _ => Err(SgtError::NotInSgtGroup),
    }
}

/// Checks that `account_data` (owned by `owner_program`) is a Token-2022
/// account holding exactly one `expected_mint`, owned by `expected_owner`.
/// Accepts `Initialized` and `Frozen` (real SGT accounts are frozen).
pub fn check_sgt_token_account(
    owner_program: &[u8; 32],
    account_data: &[u8],
    expected_mint: &[u8; 32],
    expected_owner: &[u8; 32],
) -> Result<(), SgtError> {
    if owner_program != &TOKEN_2022_PROGRAM {
        return Err(SgtError::NotToken2022);
    }
    if account_data.len() < BASE_LEN {
        return Err(SgtError::NotATokenAccount);
    }
    // With extensions, the byte after the base must mark a token account (not a mint).
    if account_data.len() > BASE_LEN && account_data[ACCOUNT_TYPE_OFFSET] != ACCOUNT_TYPE_ACCOUNT {
        return Err(SgtError::NotATokenAccount);
    }
    match account_data[ACCOUNT_STATE_OFFSET] {
        STATE_INITIALIZED | STATE_FROZEN => {}
        _ => return Err(SgtError::AccountNotInitialized),
    }
    if &account_data[ACCOUNT_MINT] != expected_mint {
        return Err(SgtError::WrongMint);
    }
    if &account_data[ACCOUNT_OWNER] != expected_owner {
        return Err(SgtError::WrongOwner);
    }
    let mut amount = [0u8; 8];
    amount.copy_from_slice(&account_data[ACCOUNT_AMOUNT]);
    if u64::from_le_bytes(amount) != 1 {
        return Err(SgtError::NotHeld);
    }
    Ok(())
}
