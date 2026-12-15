//! SGT checks against real mainnet account bytes.
//!
//! Fixtures were read from mainnet on 2026-12-13 (slot ~481,145,262):
//! - `sgt_mint.hex`: SGT `5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj`
//!   (the example in Solana Mobile's docs), member #20 of the SGT group.
//! - `sgt_group_mint.hex`: the SGT group mint `GT22s89n…`.
//! - `sgt_token_account.hex`: the Token-2022 account holding that SGT
//!   (`sgt_token_account.meta.txt` has its owner; its state is frozen).
//! - `non_sgt_token2022_mint.hex`: PYUSD, a Token-2022 mint with a metadata
//!   pointer but no SGT group.
use stirps_core::sgt::*;

fn hex(s: &str) -> Vec<u8> {
    let s = s.trim();
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

fn b58(s: &str) -> [u8; 32] {
    const A: &[u8] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let mut out = [0u8; 32];
    for c in s.bytes() {
        let mut carry = A.iter().position(|&x| x == c).expect("base58 char") as u32;
        for b in out.iter_mut().rev() {
            carry += *b as u32 * 58;
            *b = carry as u8;
            carry >>= 8;
        }
        assert_eq!(carry, 0, "base58 overflow");
    }
    out
}

fn meta(key: &str) -> String {
    include_str!("fixtures/sgt_token_account.meta.txt")
        .lines()
        .find_map(|l| l.strip_prefix(&format!("{key}=")))
        .unwrap()
        .to_string()
}

const SGT_MINT: &str = "5mXbkqKz883aufhAsx3p5Z1NcvD2ppZbdTTznM6oUKLj";
const SGT_GROUP_ADDR: &str = "GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te";
const PYUSD_MINT: &str = "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo";

#[test]
fn constants_match_the_official_addresses() {
    assert_eq!(
        SGT_GROUP,
        b58("GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te")
    );
    assert_eq!(
        TOKEN_2022_PROGRAM,
        b58("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb")
    );
}

#[test]
fn real_sgt_mint_passes() {
    let data = hex(include_str!("fixtures/sgt_mint.hex"));
    assert_eq!(
        check_sgt_mint(&TOKEN_2022_PROGRAM, &b58(SGT_MINT), &data),
        Ok(SgtMint { member_number: 20 })
    );
}

#[test]
fn sgt_group_mint_itself_is_not_a_member() {
    let data = hex(include_str!("fixtures/sgt_group_mint.hex"));
    assert_eq!(
        check_sgt_mint(&TOKEN_2022_PROGRAM, &b58(SGT_GROUP_ADDR), &data),
        Err(SgtError::NotInSgtGroup)
    );
}

#[test]
fn other_token2022_mint_fails() {
    let data = hex(include_str!("fixtures/non_sgt_token2022_mint.hex"));
    assert!(check_sgt_mint(&TOKEN_2022_PROGRAM, &b58(PYUSD_MINT), &data).is_err());
}

#[test]
fn wrong_owner_program_fails() {
    let data = hex(include_str!("fixtures/sgt_mint.hex"));
    assert_eq!(
        check_sgt_mint(&[0; 32], &b58(SGT_MINT), &data),
        Err(SgtError::NotToken2022)
    );
}

/// Finds the byte offset of `needle` inside `hay` (for targeted tampering).
fn find_all(hay: &[u8], needle: &[u8]) -> Vec<usize> {
    (0..=hay.len() - needle.len())
        .filter(|&i| &hay[i..i + needle.len()] == needle)
        .collect()
}

#[test]
fn tampered_group_or_pointer_fails() {
    let data = hex(include_str!("fixtures/sgt_mint.hex"));
    let hits = find_all(&data, &SGT_GROUP);
    // MetadataPointer target and TokenGroupMember group both hold GT22…
    assert_eq!(hits.len(), 2, "expected GT22 twice in the SGT mint");
    let mut results = Vec::new();
    for at in hits {
        let mut t = data.clone();
        t[at] ^= 0xff;
        results.push(check_sgt_mint(&TOKEN_2022_PROGRAM, &b58(SGT_MINT), &t));
    }
    results.sort_by_key(|r| format!("{r:?}"));
    assert_eq!(
        results,
        vec![
            Err(SgtError::NotInSgtGroup),
            Err(SgtError::WrongMetadataPointer)
        ]
    );
}

#[test]
fn truncated_mint_fails() {
    let data = hex(include_str!("fixtures/sgt_mint.hex"));
    for cut in [0, 82, 165, 166, 200] {
        assert!(
            check_sgt_mint(&TOKEN_2022_PROGRAM, &b58(SGT_MINT), &data[..cut]).is_err(),
            "cut {cut}"
        );
    }
}

#[test]
fn real_mints_with_authorities_are_not_valid_launch_coins() {
    use stirps_core::mint::{check_launch_mint, MintError};
    // The SGT mint has a mint and freeze authority; PYUSD has both plus extensions.
    let sgt = hex(include_str!("fixtures/sgt_mint.hex"));
    assert_eq!(
        check_launch_mint(true, &sgt),
        Err(MintError::HasMintAuthority)
    );
    let pyusd = hex(include_str!("fixtures/non_sgt_token2022_mint.hex"));
    assert!(check_launch_mint(true, &pyusd).is_err());
}

#[test]
fn real_sgt_bytes_presented_as_another_mint_fail() {
    // An attacker can't present a genuine SGT's bytes under a different mint address.
    let data = hex(include_str!("fixtures/sgt_mint.hex"));
    assert_eq!(
        check_sgt_mint(&TOKEN_2022_PROGRAM, &[42; 32], &data),
        Err(SgtError::MemberMintMismatch)
    );
}

#[test]
fn tampered_member_mint_fails() {
    let data = hex(include_str!("fixtures/sgt_mint.hex"));
    let mint = b58(SGT_MINT);
    // The mint address appears in GroupMemberPointer (type 22) and TokenGroupMember (type 23).
    // Walk the TLV list to find TokenGroupMember.mint precisely.
    let mut at = 166;
    let mut member_mint_at = None;
    while at + 4 <= data.len() {
        let t = u16::from_le_bytes([data[at], data[at + 1]]);
        let l = u16::from_le_bytes([data[at + 2], data[at + 3]]) as usize;
        if t == 0 {
            break;
        }
        if t == 23 {
            member_mint_at = Some(at + 4);
        }
        at += 4 + l;
    }
    let off = member_mint_at.expect("TokenGroupMember present");
    assert_eq!(
        &data[off..off + 32],
        &mint,
        "fixture member mint is the SGT mint"
    );
    let mut t = data.clone();
    t[off] ^= 0x01;
    assert_eq!(
        check_sgt_mint(&TOKEN_2022_PROGRAM, &mint, &t),
        Err(SgtError::MemberMintMismatch)
    );
}

#[test]
fn real_frozen_sgt_token_account_passes() {
    let data = hex(include_str!("fixtures/sgt_token_account.hex"));
    assert_eq!(
        meta("state"),
        "frozen",
        "fixture should be a real frozen SGT account"
    );
    assert_eq!(meta("mint"), SGT_MINT);
    let owner = b58(&meta("owner"));
    assert_eq!(
        check_sgt_token_account(&TOKEN_2022_PROGRAM, &data, &b58(SGT_MINT), &owner),
        Ok(())
    );
}

#[test]
fn token_account_rules() {
    let data = hex(include_str!("fixtures/sgt_token_account.hex"));
    let owner = b58(&meta("owner"));
    let mint = b58(SGT_MINT);

    assert_eq!(
        check_sgt_token_account(&[0; 32], &data, &mint, &owner),
        Err(SgtError::NotToken2022)
    );
    assert_eq!(
        check_sgt_token_account(&TOKEN_2022_PROGRAM, &data, &[1; 32], &owner),
        Err(SgtError::WrongMint)
    );
    assert_eq!(
        check_sgt_token_account(&TOKEN_2022_PROGRAM, &data, &mint, &[1; 32]),
        Err(SgtError::WrongOwner)
    );

    let mut empty = data.clone();
    empty[64..72].copy_from_slice(&0u64.to_le_bytes());
    assert_eq!(
        check_sgt_token_account(&TOKEN_2022_PROGRAM, &empty, &mint, &owner),
        Err(SgtError::NotHeld)
    );

    let mut uninit = data.clone();
    uninit[108] = 0;
    assert_eq!(
        check_sgt_token_account(&TOKEN_2022_PROGRAM, &uninit, &mint, &owner),
        Err(SgtError::AccountNotInitialized)
    );

    let mut thawed = data.clone();
    thawed[108] = 1;
    assert_eq!(
        check_sgt_token_account(&TOKEN_2022_PROGRAM, &thawed, &mint, &owner),
        Ok(())
    );

    // A mint's bytes can't pass as a token account.
    let mint_bytes = hex(include_str!("fixtures/sgt_mint.hex"));
    assert_eq!(
        check_sgt_token_account(&TOKEN_2022_PROGRAM, &mint_bytes, &mint, &owner),
        Err(SgtError::NotATokenAccount)
    );
    assert_eq!(
        check_sgt_token_account(&TOKEN_2022_PROGRAM, &data[..100], &mint, &owner),
        Err(SgtError::NotATokenAccount)
    );
}
