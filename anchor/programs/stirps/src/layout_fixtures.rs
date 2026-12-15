//! Cross-language layout fixtures.
//!
//! Serializes one `Config`, `Launch` and `CommitRecord` (every field a distinct
//! value) with Anchor's own `try_serialize` and writes them, with their
//! discriminators, sizes and expected field values, to
//! `app/src/solana/fixtures/accounts.json`. The app's TypeScript decoder test
//! reads that file, so the app can never drift from the program's real layout.
//!
//! `STIRPS_WRITE_FIXTURES=1 cargo test -p stirps layout` rewrites the file;
//! a plain `cargo test` fails if the file no longer matches the program.
#![cfg(test)]

use crate::constants::*;
use crate::state::*;
use anchor_lang::prelude::Pubkey;
use anchor_lang::{AccountSerialize, Discriminator, Space};

fn pk(seed: u8) -> Pubkey {
    let mut b = [0u8; 32];
    for (i, x) in b.iter_mut().enumerate() {
        *x = seed.wrapping_mul(7).wrapping_add(i as u8);
    }
    Pubkey::new_from_array(b)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn bytes_of<T: AccountSerialize>(acc: &T) -> Vec<u8> {
    let mut out = Vec::new();
    acc.try_serialize(&mut out).unwrap();
    out
}

fn disc_json(d: &[u8]) -> String {
    format!(
        "[{}]",
        d.iter()
            .map(|x| x.to_string())
            .collect::<Vec<_>>()
            .join(",")
    )
}

fn sample_launch() -> Launch {
    Launch {
        creator: pk(1),
        launch_id: 0x0102_0304_0506_0708,
        coin_mint: pk(2),
        coin_token_program: pk(3),
        coin_decimals: 6,
        coins_for_sale: 1_000_000_000_000,
        pool_coins: 400_000_000_001,
        price_num: 3,
        price_den: 2,
        per_phone_cap: 10_000_000_000,
        window_start: 1_797_200_000,
        window_end: -1_797_286_400, // negative on purpose: proves i64 sign handling
        min_raise_lamports: 5_000_000_000,
        pool_share_bps: 4_000,
        tge_unlock_bps: 2_500,
        vesting_duration_secs: 604_800,
        unsold_policy: UnsoldPolicy::Burn,
        pool_reserve_lamports: 220_000_000,
        commit_buckets: [1, 2, 3, 4, 5, 6, 7, 8, 9, 4_294_967_295],
        total_participants: 4_294_967_295,
        total_deposited_lamports: u64::MAX,
        oversubscribed: true,
        boundary: 7,
        cap_star: 7_123_456_789,
        total_allocated_coins: 999_999_999_999,
        leftover_coins: 11,
        total_raised_lamports: 12_345_678_901,
        pool_sol_lamports: 4_938_271_560,
        creator_sol_lamports: 7_407_407_341,
        pool_coin_amount: 3_292_181_040,
        unsold_coins: 42,
        state: LaunchState::PoolOpen,
        creator_sol_claimed: false,
        creator_reclaimed_failed: true,
        pool_opened_at: 1_797_300_000,
        pool_state: pk(4),
        lp_mint: pk(5),
        lp_burn_amount: 88_888_888,
        bump: 255,
        sale_vault_bump: 254,
        sol_vault_bump: 253,
        pool_payer_bump: 252,
        pool_state_bump: 251,
    }
}

fn launch_fields(l: &Launch) -> String {
    let b = l
        .commit_buckets
        .iter()
        .map(|x| x.to_string())
        .collect::<Vec<_>>()
        .join(",");
    format!(
        concat!(
            "{{\"creator\":\"{}\",\"launchId\":\"{}\",\"coinMint\":\"{}\",\"coinTokenProgram\":\"{}\",\"coinDecimals\":{},",
            "\"coinsForSale\":\"{}\",\"poolCoins\":\"{}\",\"priceNum\":\"{}\",\"priceDen\":\"{}\",\"perPhoneCap\":\"{}\",",
            "\"windowStart\":\"{}\",\"windowEnd\":\"{}\",\"minRaiseLamports\":\"{}\",\"poolShareBps\":{},\"tgeUnlockBps\":{},",
            "\"vestingDurationSecs\":\"{}\",\"unsoldPolicy\":\"{}\",\"poolReserveLamports\":\"{}\",\"commitBuckets\":[{}],",
            "\"totalParticipants\":{},\"totalDepositedLamports\":\"{}\",\"oversubscribed\":{},\"boundary\":{},\"capStar\":\"{}\",",
            "\"totalAllocatedCoins\":\"{}\",\"leftoverCoins\":\"{}\",\"totalRaisedLamports\":\"{}\",\"poolSolLamports\":\"{}\",",
            "\"creatorSolLamports\":\"{}\",\"poolCoinAmount\":\"{}\",\"unsoldCoins\":\"{}\",\"state\":\"{}\",\"creatorSolClaimed\":{},",
            "\"creatorReclaimedFailed\":{},\"poolOpenedAt\":\"{}\",\"poolState\":\"{}\",\"lpMint\":\"{}\",\"lpBurnAmount\":\"{}\",",
            "\"bump\":{},\"saleVaultBump\":{},\"solVaultBump\":{},\"poolPayerBump\":{},\"poolStateBump\":{}}}"
        ),
        l.creator, l.launch_id, l.coin_mint, l.coin_token_program, l.coin_decimals,
        l.coins_for_sale, l.pool_coins, l.price_num, l.price_den, l.per_phone_cap,
        l.window_start, l.window_end, l.min_raise_lamports, l.pool_share_bps, l.tge_unlock_bps,
        l.vesting_duration_secs, "Burn", l.pool_reserve_lamports, b,
        l.total_participants, l.total_deposited_lamports, l.oversubscribed, l.boundary, l.cap_star,
        l.total_allocated_coins, l.leftover_coins, l.total_raised_lamports, l.pool_sol_lamports,
        l.creator_sol_lamports, l.pool_coin_amount, l.unsold_coins, "PoolOpen", l.creator_sol_claimed,
        l.creator_reclaimed_failed, l.pool_opened_at, l.pool_state, l.lp_mint, l.lp_burn_amount,
        l.bump, l.sale_vault_bump, l.sol_vault_bump, l.pool_payer_bump, l.pool_state_bump,
    )
}

fn pdas_json(l: &Launch, sgt_mint: &Pubkey) -> String {
    let pid = crate::ID;
    let f = |seeds: &[&[u8]]| {
        let (k, b) = Pubkey::find_program_address(seeds, &pid);
        format!("{{\"address\":\"{k}\",\"bump\":{b}}}")
    };
    let id = l.launch_id.to_le_bytes();
    let (launch, _) = Pubkey::find_program_address(&[LAUNCH_SEED, l.creator.as_ref(), &id], &pid);
    format!(
        concat!(
            "{{\"programId\":\"{}\",\"creator\":\"{}\",\"launchId\":\"{}\",\"sgtMint\":\"{}\",",
            "\"config\":{},\"launch\":{},\"saleVault\":{},\"solVault\":{},\"poolPayer\":{},\"poolState\":{},\"commitRecord\":{}}}"
        ),
        pid, l.creator, l.launch_id, sgt_mint,
        f(&[CONFIG_SEED]),
        f(&[LAUNCH_SEED, l.creator.as_ref(), &id]),
        f(&[SALE_VAULT_SEED, launch.as_ref()]),
        f(&[SOL_VAULT_SEED, launch.as_ref()]),
        f(&[POOL_PAYER_SEED, launch.as_ref()]),
        f(&[POOL_STATE_SEED, launch.as_ref()]),
        f(&[COMMIT_SEED, launch.as_ref(), sgt_mint.as_ref()]),
    )
}

fn fixture_json() -> String {
    let config = Config {
        admin: pk(10),
        pass_signer: pk(11),
        bump: 250,
    };
    let launch = sample_launch();
    let commit = CommitRecord {
        launch: pk(20),
        buyer: pk(21),
        sgt_mint: pk(22),
        level: 10,
        deposit_lamports: 15_000_000_000,
        pass_kind: PassKind::DevnetJudgePass,
        tokens_claimed: 1_234_567,
        refund_claimed: true,
        refunded_lamports: 4_321,
        bump: 249,
    };
    format!(
        concat!(
            "{{\n",
            "  \"generatedBy\": \"anchor/programs/stirps/src/layout_fixtures.rs\",\n",
            "  \"config\": {{\"discriminator\":{},\"space\":{},\"hex\":\"{}\",\"fields\":{{\"admin\":\"{}\",\"passSigner\":\"{}\",\"bump\":{}}}}},\n",
            "  \"launch\": {{\"discriminator\":{},\"space\":{},\"hex\":\"{}\",\"fields\":{}}},\n",
            "  \"pdas\": {},
",
            "  \"commitRecord\": {{\"discriminator\":{},\"space\":{},\"hex\":\"{}\",\"fields\":{{\"launch\":\"{}\",\"buyer\":\"{}\",\"sgtMint\":\"{}\",\"level\":{},\"depositLamports\":\"{}\",\"passKind\":\"DevnetJudgePass\",\"tokensClaimed\":\"{}\",\"refundClaimed\":{},\"refundedLamports\":\"{}\",\"bump\":{}}}}}\n",
            "}}\n"
        ),
        disc_json(Config::DISCRIMINATOR), 8 + Config::INIT_SPACE, hex(&bytes_of(&config)),
        config.admin, config.pass_signer, config.bump,
        disc_json(Launch::DISCRIMINATOR), 8 + Launch::INIT_SPACE, hex(&bytes_of(&launch)), launch_fields(&launch),
        pdas_json(&launch, &commit.sgt_mint),
        disc_json(CommitRecord::DISCRIMINATOR), 8 + CommitRecord::INIT_SPACE, hex(&bytes_of(&commit)),
        commit.launch, commit.buyer, commit.sgt_mint, commit.level, commit.deposit_lamports,
        commit.tokens_claimed, commit.refund_claimed, commit.refunded_lamports, commit.bump,
    )
}

#[test]
fn layout_fixture_matches_program() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../app/src/solana/fixtures/accounts.json"
    );
    let json = fixture_json();
    if std::env::var("STIRPS_WRITE_FIXTURES").is_ok() {
        std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
        std::fs::write(path, &json).unwrap();
    }
    let on_disk = std::fs::read_to_string(path).expect("run once with STIRPS_WRITE_FIXTURES=1");
    assert_eq!(
        on_disk.replace("\r\n", "\n"),
        json,
        "app fixture is stale: rerun with STIRPS_WRITE_FIXTURES=1"
    );
}

#[test]
fn serialized_size_equals_init_space() {
    // Every field is fixed-size, so the bytes written equal the space allocated.
    assert_eq!(bytes_of(&sample_launch()).len(), 8 + Launch::INIT_SPACE);
}
