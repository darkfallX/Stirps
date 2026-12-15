//! Equal split by water-filling over 10 fixed commit levels.
//!
//! Each phone (SGT) commits once, at one of ten levels `L_k = k * cap / 10`.
//! The launch only stores how many phones sit at each level (`buckets`).
//!
//! If total demand fits the supply `S`, everyone gets what they committed.
//! Otherwise every phone gets `min(commit, C*)`, where `C*` is the largest
//! whole number of coin base units such that the allocations fit in `S`.
//! The leftover `S - allocated` ("dust") is always smaller than the number
//! of phones that were capped, so less than one base unit per capped phone.
//!
//! Money: buyers deposit the exact lamport price of their level. At claim,
//! `cost = ceil(allocation * price_num / price_den)` and
//! `refund = deposit - cost`. Because every refund comes from that buyer's
//! own deposit, the vault can never pay out more than it holds.

/// Number of commit levels.
pub const LEVELS: usize = 10;

/// Errors from the split maths.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SplitError {
    /// `per_phone_cap` is zero.
    ZeroCap,
    /// `per_phone_cap` is not divisible by 10, so the levels would not be whole.
    CapNotDivisibleBy10,
    /// A level outside `1..=10` was given.
    InvalidLevel,
    /// The price numerator or denominator is zero.
    InvalidPrice,
    /// One level does not cost a whole number of lamports.
    PriceNotExactPerLevel,
    /// A value does not fit in its integer type.
    Overflow,
    /// A deposit is smaller than the cost charged against it (never happens
    /// for consistent inputs; checked so a bug can't underflow).
    DepositBelowCost,
    /// TGE unlock above 100% or a negative vesting duration.
    InvalidVesting,
    /// Pool share outside 1..=10_000 basis points.
    InvalidPoolShare,
}

/// Result of closing the window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SplitOutcome {
    /// True when demand was larger than supply.
    pub oversubscribed: bool,
    /// Index `j` (0..=9) of the level just below the cap when oversubscribed.
    /// Phones at levels `<= j` get their full commit; phones above get `cap_star`.
    /// Set to 10 when not oversubscribed.
    pub boundary: u8,
    /// The uniform cap `C*` in coin base units. Equal to `per_phone_cap` when
    /// not oversubscribed (nobody is capped).
    pub cap_star: u64,
    /// Total coin base units allocated to buyers.
    pub allocated: u64,
    /// `supply - allocated`. When oversubscribed this is the rounding dust
    /// (strictly less than the number of capped phones); otherwise it is the
    /// unsold supply.
    pub leftover: u64,
}

/// Coin base units committed at `level` (1..=10).
pub fn level_amount(per_phone_cap: u64, level: u8) -> Result<u64, SplitError> {
    check_cap(per_phone_cap)?;
    if !(1..=LEVELS as u8).contains(&level) {
        return Err(SplitError::InvalidLevel);
    }
    Ok((per_phone_cap / LEVELS as u64) * level as u64)
}

fn check_cap(per_phone_cap: u64) -> Result<(), SplitError> {
    if per_phone_cap == 0 {
        return Err(SplitError::ZeroCap);
    }
    if per_phone_cap % LEVELS as u64 != 0 {
        return Err(SplitError::CapNotDivisibleBy10);
    }
    Ok(())
}

/// Checks launch parameters at create time.
///
/// Price is `price_num / price_den` lamports per coin base unit. One level
/// (`cap / 10` base units) must cost a whole number of lamports, so every
/// deposit is exact and the common not-oversubscribed case has no rounding.
pub fn validate_params(
    per_phone_cap: u64,
    price_num: u64,
    price_den: u64,
) -> Result<(), SplitError> {
    check_cap(per_phone_cap)?;
    if price_num == 0 || price_den == 0 {
        return Err(SplitError::InvalidPrice);
    }
    let step = (per_phone_cap / LEVELS as u64) as u128;
    if (step * price_num as u128) % price_den as u128 != 0 {
        return Err(SplitError::PriceNotExactPerLevel);
    }
    // The full cap's deposit must fit in u64 lamports.
    deposit_for_level(per_phone_cap, LEVELS as u8, price_num, price_den)?;
    Ok(())
}

/// Exact lamports a buyer deposits to commit at `level`.
pub fn deposit_for_level(
    per_phone_cap: u64,
    level: u8,
    price_num: u64,
    price_den: u64,
) -> Result<u64, SplitError> {
    if price_num == 0 || price_den == 0 {
        return Err(SplitError::InvalidPrice);
    }
    let amount = level_amount(per_phone_cap, level)? as u128;
    let num = amount * price_num as u128;
    if num % price_den as u128 != 0 {
        return Err(SplitError::PriceNotExactPerLevel);
    }
    u64::try_from(num / price_den as u128).map_err(|_| SplitError::Overflow)
}

/// Total coin base units committed across all levels.
pub fn total_demand(per_phone_cap: u64, buckets: &[u32; LEVELS]) -> Result<u128, SplitError> {
    check_cap(per_phone_cap)?;
    let step = (per_phone_cap / LEVELS as u64) as u128;
    let mut total: u128 = 0;
    for (i, &count) in buckets.iter().enumerate() {
        let level = (i + 1) as u128;
        total = total
            .checked_add(count as u128 * level * step)
            .ok_or(SplitError::Overflow)?;
    }
    Ok(total)
}

/// Works out the equal split when the window closes. Ten iterations at most.
pub fn compute_split(
    per_phone_cap: u64,
    supply: u64,
    buckets: &[u32; LEVELS],
) -> Result<SplitOutcome, SplitError> {
    check_cap(per_phone_cap)?;
    let step = (per_phone_cap / LEVELS as u64) as u128;
    let s = supply as u128;
    let demand = total_demand(per_phone_cap, buckets)?;

    if demand <= s {
        let allocated = demand as u64; // demand <= supply <= u64::MAX
        return Ok(SplitOutcome {
            oversubscribed: false,
            boundary: LEVELS as u8,
            cap_star: per_phone_cap,
            allocated,
            leftover: supply - allocated,
        });
    }

    // Oversubscribed. below = units held by phones at levels <= j,
    // above = number of phones at levels > j. Level 0 is "nobody".
    let mut below: u128 = 0;
    let mut above: u128 = buckets.iter().map(|&c| c as u128).sum();
    for (j, &count_at_next) in buckets.iter().enumerate() {
        // Allocation if the cap were exactly L_{j+1}.
        let next_level = (j as u128 + 1) * step;
        if below + above * next_level >= s {
            // C* lies in [L_j, L_{j+1}]. `above > 0` here: if it were 0,
            // `below` would already be all demand, which is > s, but the
            // previous iteration's check (which failed) bounds `below` < s.
            debug_assert!(above > 0);
            let cap_star = (s - below) / above;
            let allocated = below + above * cap_star;
            debug_assert!(allocated <= s && s - allocated < above);
            return Ok(SplitOutcome {
                oversubscribed: true,
                boundary: j as u8,
                cap_star: cap_star as u64,
                allocated: allocated as u64,
                leftover: (s - allocated) as u64,
            });
        }
        // Phones at level j+1 are fully served below the cap; move them down.
        let count = count_at_next as u128;
        below += count * next_level;
        above -= count;
    }
    // Unreachable: at j = 9 the check equals `demand >= s`, which holds.
    Err(SplitError::Overflow)
}

/// Coin base units a buyer who committed `committed` receives.
pub fn allocation(outcome: &SplitOutcome, committed: u64) -> u64 {
    if outcome.oversubscribed {
        committed.min(outcome.cap_star)
    } else {
        committed
    }
}

/// Lamports charged for `allocated` coin base units, rounded up.
pub fn cost_lamports(allocated: u64, price_num: u64, price_den: u64) -> Result<u64, SplitError> {
    if price_num == 0 || price_den == 0 {
        return Err(SplitError::InvalidPrice);
    }
    let num = allocated as u128 * price_num as u128;
    let den = price_den as u128;
    u64::try_from(num.div_ceil(den)).map_err(|_| SplitError::Overflow)
}

/// Lamports returned to a buyer: deposit minus cost.
pub fn refund_lamports(deposit: u64, cost: u64) -> Result<u64, SplitError> {
    deposit
        .checked_sub(cost)
        .ok_or(SplitError::DepositBelowCost)
}

/// The exact sum of every buyer's [`cost_lamports`], from the buckets alone
/// (10 iterations, no per-buyer data).
///
/// Every phone at one level pays the same, so the sum is per level:
/// - phones fully served (all levels when not oversubscribed, or levels
///   `<= boundary` when oversubscribed) pay their level's exact deposit;
/// - capped phones (levels `> boundary`) each pay `cost_lamports(cap_star)`.
///
/// Because each buyer's refund is `deposit - cost`, it follows that
/// `total_deposited - total_raised == total refunds`, to the lamport.
pub fn total_raised_lamports(
    per_phone_cap: u64,
    buckets: &[u32; LEVELS],
    outcome: &SplitOutcome,
    price_num: u64,
    price_den: u64,
) -> Result<u64, SplitError> {
    let capped_cost = cost_lamports(outcome.cap_star, price_num, price_den)? as u128;
    let mut total: u128 = 0;
    for (i, &count) in buckets.iter().enumerate() {
        let level = (i + 1) as u8;
        let fully_served = !outcome.oversubscribed || (i as u8) < outcome.boundary;
        let each = if fully_served {
            deposit_for_level(per_phone_cap, level, price_num, price_den)? as u128
        } else {
            capped_cost
        };
        total = total
            .checked_add(count as u128 * each)
            .ok_or(SplitError::Overflow)?;
    }
    u64::try_from(total).map_err(|_| SplitError::Overflow)
}

/// Sum of all deposits, from the buckets alone.
pub fn total_deposited_lamports(
    per_phone_cap: u64,
    buckets: &[u32; LEVELS],
    price_num: u64,
    price_den: u64,
) -> Result<u64, SplitError> {
    let mut total: u128 = 0;
    for (i, &count) in buckets.iter().enumerate() {
        let each = deposit_for_level(per_phone_cap, (i + 1) as u8, price_num, price_den)? as u128;
        total = total
            .checked_add(count as u128 * each)
            .ok_or(SplitError::Overflow)?;
    }
    u64::try_from(total).map_err(|_| SplitError::Overflow)
}

/// Basis points in 100%.
pub const BPS: u64 = 10_000;

/// Raydium CPMM locks 100 LP and needs `isqrt(amount_0 * amount_1) > 100`.
pub const RAYDIUM_LOCKED_LP: u128 = 100;

/// How the raise and the coins are split when the pool opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PoolPlan {
    /// Lamports that go into the pool (wrapped as WSOL).
    pub pool_sol: u64,
    /// Lamports the creator can claim.
    pub creator_sol: u64,
    /// Coins that go into the pool: `pool_sol` worth at the sale price, plus
    /// the oversubscription rounding dust.
    pub pool_coins: u64,
    /// Coins left over for the unsold policy (return to creator or burn):
    /// the unused part of the pool reserve, plus unsold sale coins when the
    /// launch was not oversubscribed.
    pub unsold_coins: u64,
    /// False when the pool would be too small for Raydium to open
    /// (either side zero, or `isqrt(coins * sol) <= 100`). The launch then fails
    /// and everyone is refunded, instead of getting stuck.
    pub viable: bool,
}

/// Plans the pool so it opens **at the sale price**.
///
/// `pool_sol = floor(total_raised * pool_share_bps / 10_000)`; the pool gets
/// `floor(pool_sol * price_den / price_num)` coins (capped at the reserve the
/// creator deposited). A fixed coin amount would open the pool below the sale
/// price whenever the launch is undersubscribed.
pub fn pool_plan(
    outcome: &SplitOutcome,
    total_raised: u64,
    pool_share_bps: u16,
    pool_coin_reserve: u64,
    price_num: u64,
    price_den: u64,
) -> Result<PoolPlan, SplitError> {
    if pool_share_bps == 0 || pool_share_bps as u64 > BPS {
        return Err(SplitError::InvalidPoolShare);
    }
    if price_num == 0 || price_den == 0 {
        return Err(SplitError::InvalidPrice);
    }
    let pool_sol = (total_raised as u128 * pool_share_bps as u128 / BPS as u128) as u64;
    let creator_sol = total_raised - pool_sol;
    let matched = (pool_sol as u128 * price_den as u128 / price_num as u128)
        .min(pool_coin_reserve as u128) as u64;
    let reserve_unused = pool_coin_reserve - matched;
    let (pool_coins, unsold_coins) = if outcome.oversubscribed {
        (
            matched
                .checked_add(outcome.leftover)
                .ok_or(SplitError::Overflow)?,
            reserve_unused,
        )
    } else {
        (
            matched,
            reserve_unused
                .checked_add(outcome.leftover)
                .ok_or(SplitError::Overflow)?,
        )
    };
    let viable = pool_sol > 0
        && pool_coins > 0
        && isqrt(pool_sol as u128 * pool_coins as u128) > RAYDIUM_LOCKED_LP;
    Ok(PoolPlan {
        pool_sol,
        creator_sol,
        pool_coins,
        unsold_coins,
        viable,
    })
}

/// Minimum pool coin reserve so a full sale can be matched at the sale price:
/// `ceil(coins_for_sale * pool_share_bps / 10_000)`.
pub fn min_pool_coin_reserve(coins_for_sale: u64, pool_share_bps: u16) -> u64 {
    (coins_for_sale as u128 * pool_share_bps as u128).div_ceil(BPS as u128) as u64
}

/// Integer square root (floor), no float, no std.
pub fn isqrt(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let mut x = n;
    let mut y = x.div_ceil(2);
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    x
}

/// Coins a buyer may have claimed by `now_unix`.
///
/// Nothing before the pool opens. At open, `tge = floor(allocated * tge_bps / 10_000)`
/// unlocks; the rest unlocks linearly over `vesting_duration_secs`. A zero
/// duration unlocks everything at open. All maths in u128; the result never
/// exceeds `allocated`.
pub fn vested_amount(
    allocated: u64,
    tge_unlock_bps: u16,
    vesting_duration_secs: i64,
    pool_opened_at: i64,
    now_unix: i64,
) -> Result<u64, SplitError> {
    if tge_unlock_bps as u64 > BPS || vesting_duration_secs < 0 {
        return Err(SplitError::InvalidVesting);
    }
    if now_unix < pool_opened_at {
        return Ok(0);
    }
    let elapsed = (now_unix as i128 - pool_opened_at as i128) as u128;
    let duration = vesting_duration_secs as u128;
    if duration == 0 || elapsed >= duration {
        return Ok(allocated);
    }
    let a = allocated as u128;
    let tge = a * tge_unlock_bps as u128 / BPS as u128;
    let vested = tge + (a - tge) * elapsed / duration;
    Ok(vested as u64) // vested <= a <= u64::MAX
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Small deterministic PRNG so tests need no crates.
    struct Lcg(u64);
    impl Lcg {
        fn next(&mut self) -> u64 {
            self.0 = self
                .0
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            self.0 >> 11
        }
        fn below(&mut self, n: u64) -> u64 {
            self.next() % n
        }
    }

    /// Reference answer from the full list of commits: the largest integer C
    /// with sum(min(c_i, C)) <= S, by binary search. Independent of buckets.
    fn brute_cap_star(commits: &[u64], supply: u64, cap: u64) -> u64 {
        let f = |c: u64| -> u128 { commits.iter().map(|&x| x.min(c) as u128).sum() };
        let (mut lo, mut hi) = (0u64, cap);
        while lo < hi {
            let mid = lo + (hi - lo).div_ceil(2);
            if f(mid) <= supply as u128 {
                lo = mid
            } else {
                hi = mid - 1
            }
        }
        lo
    }

    fn buckets_of(commits_levels: &[u8]) -> [u32; LEVELS] {
        let mut b = [0u32; LEVELS];
        for &l in commits_levels {
            b[(l - 1) as usize] += 1;
        }
        b
    }

    #[test]
    fn levels_are_tenths_of_the_cap() {
        assert_eq!(level_amount(1_000, 1), Ok(100));
        assert_eq!(level_amount(1_000, 10), Ok(1_000));
        assert_eq!(level_amount(1_000, 0), Err(SplitError::InvalidLevel));
        assert_eq!(level_amount(1_000, 11), Err(SplitError::InvalidLevel));
        assert_eq!(level_amount(1_005, 1), Err(SplitError::CapNotDivisibleBy10));
        assert_eq!(level_amount(0, 1), Err(SplitError::ZeroCap));
    }

    #[test]
    fn undersubscribed_everyone_gets_their_commit() {
        // cap 1000 -> levels 100..1000. Phones at levels 1, 5, 10 = 1600 units.
        let b = buckets_of(&[1, 5, 10]);
        let o = compute_split(1_000, 5_000, &b).unwrap();
        assert!(!o.oversubscribed);
        assert_eq!(o.allocated, 1_600);
        assert_eq!(o.leftover, 3_400);
        assert_eq!(allocation(&o, 1_000), 1_000);
    }

    #[test]
    fn exactly_full_is_not_oversubscribed() {
        let b = buckets_of(&[10, 10]);
        let o = compute_split(1_000, 2_000, &b).unwrap();
        assert!(!o.oversubscribed);
        assert_eq!((o.allocated, o.leftover), (2_000, 0));
    }

    #[test]
    fn oversubscribed_worked_example() {
        // Supply 2_500. Commits: 100, 300, 1000, 1000, 1000 (levels 1,3,10,10,10).
        // C* solves 100 + 300 + 3C = 2500 -> C = 700.
        let b = buckets_of(&[1, 3, 10, 10, 10]);
        let o = compute_split(1_000, 2_500, &b).unwrap();
        assert!(o.oversubscribed);
        assert_eq!(o.cap_star, 700);
        assert_eq!(o.allocated, 2_500);
        assert_eq!(o.leftover, 0);
        assert_eq!(allocation(&o, 100), 100);
        assert_eq!(allocation(&o, 300), 300);
        assert_eq!(allocation(&o, 1_000), 700);
    }

    #[test]
    fn oversubscribed_with_rounding_dust() {
        // Three phones at the full cap, supply 1_000 -> C* = 333, dust 1.
        let b = buckets_of(&[10, 10, 10]);
        let o = compute_split(1_000, 1_000, &b).unwrap();
        assert_eq!((o.cap_star, o.allocated, o.leftover), (333, 999, 1));
        assert!(o.leftover < 3);
    }

    #[test]
    fn supply_smaller_than_phone_count_gives_zero_each() {
        // 5 phones, 3 units for sale: C* = 0, everything is dust, all refunded.
        let b = buckets_of(&[1, 1, 1, 1, 1]);
        let o = compute_split(10, 3, &b).unwrap();
        assert_eq!((o.cap_star, o.allocated, o.leftover), (0, 0, 3));
    }

    #[test]
    fn no_commits() {
        let o = compute_split(1_000, 10, &[0; LEVELS]).unwrap();
        assert!(!o.oversubscribed);
        assert_eq!((o.allocated, o.leftover), (0, 10));
    }

    #[test]
    fn huge_values_do_not_overflow() {
        // u32::MAX phones at every level, cap near u64::MAX.
        let cap = (u64::MAX / 10) * 10;
        let b = [u32::MAX; LEVELS];
        let o = compute_split(cap, u64::MAX, &b).unwrap();
        assert!(o.oversubscribed);
        assert_eq!(o.allocated as u128 + o.leftover as u128, u64::MAX as u128);
        let phones = u32::MAX as u128 * LEVELS as u128;
        assert!((o.leftover as u128) < phones);
    }

    #[test]
    fn matches_brute_force_on_random_launches() {
        let mut rng = Lcg(0x5717_7155);
        for case in 0..20_000 {
            let cap = (1 + rng.below(1_000)) * 10;
            let phones = rng.below(60) as usize;
            let levels: Vec<u8> = (0..phones).map(|_| 1 + rng.below(10) as u8).collect();
            let commits: Vec<u64> = levels
                .iter()
                .map(|&l| level_amount(cap, l).unwrap())
                .collect();
            let demand: u64 = commits.iter().sum();
            // Supply anywhere from 0 to above demand, to hit both regimes.
            let supply = rng.below(demand.max(1) * 2 + 1);
            let b = buckets_of(&levels);
            let o = compute_split(cap, supply, &b).unwrap();

            let allocs: Vec<u64> = commits.iter().map(|&c| allocation(&o, c)).collect();
            let sum: u64 = allocs.iter().sum();
            assert_eq!(sum, o.allocated, "case {case}");
            assert_eq!(o.allocated + o.leftover, supply, "case {case}");
            assert!(
                allocs.iter().zip(&commits).all(|(a, c)| a <= c),
                "case {case}"
            );

            if demand <= supply {
                assert!(!o.oversubscribed, "case {case}");
                assert_eq!(allocs, commits, "case {case}");
            } else {
                assert!(o.oversubscribed, "case {case}");
                assert_eq!(
                    o.cap_star,
                    brute_cap_star(&commits, supply, cap),
                    "case {case}"
                );
                let capped = commits.iter().filter(|&&c| c > o.cap_star).count() as u64;
                assert!(capped > 0, "case {case}");
                assert!(
                    o.leftover < capped,
                    "dust must be < capped phones, case {case}"
                );
                // Equal: every capped phone gets exactly the same.
                assert!(allocs
                    .iter()
                    .zip(&commits)
                    .filter(|(_, &c)| c > o.cap_star)
                    .all(|(&a, _)| a == o.cap_star));
            }
        }
    }

    #[test]
    fn deposits_and_price_validation() {
        // 1 base unit costs 3/2 lamports; one level of cap 1000 = 100 units = 150 lamports.
        assert_eq!(validate_params(1_000, 3, 2), Ok(()));
        assert_eq!(deposit_for_level(1_000, 1, 3, 2), Ok(150));
        assert_eq!(deposit_for_level(1_000, 10, 3, 2), Ok(1_500));
        // cap 10 -> level step 1 unit -> 3/2 lamports, not whole.
        assert_eq!(
            validate_params(10, 3, 2),
            Err(SplitError::PriceNotExactPerLevel)
        );
        assert_eq!(validate_params(1_000, 0, 1), Err(SplitError::InvalidPrice));
        assert_eq!(validate_params(1_000, 1, 0), Err(SplitError::InvalidPrice));
        assert_eq!(
            validate_params(u64::MAX / 10 * 10, 2, 1),
            Err(SplitError::Overflow)
        );
    }

    #[test]
    fn cost_rounds_up_and_refund_never_underflows() {
        assert_eq!(cost_lamports(333, 3, 2), Ok(500)); // 499.5 -> 500
        assert_eq!(cost_lamports(0, 3, 2), Ok(0));
        assert_eq!(refund_lamports(1_500, 500), Ok(1_000));
        assert_eq!(refund_lamports(1, 2), Err(SplitError::DepositBelowCost));
    }

    #[test]
    fn vault_is_always_solvent_on_random_launches() {
        let mut rng = Lcg(0xC0FFEE);
        for case in 0..5_000 {
            let cap = (1 + rng.below(500)) * 10 * 2; // keep the step even
            let (num, den) = (1 + rng.below(9), 2u64);
            if validate_params(cap, num, den).is_err() {
                continue;
            }
            let phones = 1 + rng.below(40) as usize;
            let levels: Vec<u8> = (0..phones).map(|_| 1 + rng.below(10) as u8).collect();
            let b = buckets_of(&levels);
            let demand: u64 = levels.iter().map(|&l| level_amount(cap, l).unwrap()).sum();
            let supply = rng.below(demand * 2 + 1);
            let o = compute_split(cap, supply, &b).unwrap();

            let mut vault: u128 = 0;
            let mut paid_out: u128 = 0;
            let mut to_project: u128 = 0;
            for &l in &levels {
                let deposit = deposit_for_level(cap, l, num, den).unwrap();
                vault += deposit as u128;
                let a = allocation(&o, level_amount(cap, l).unwrap());
                let cost = cost_lamports(a, num, den).unwrap();
                let refund = refund_lamports(deposit, cost).unwrap();
                assert_eq!(
                    cost as u128 + refund as u128,
                    deposit as u128,
                    "case {case}"
                );
                paid_out += refund as u128;
                to_project += cost as u128;
            }
            assert_eq!(paid_out + to_project, vault, "case {case}");
            // O(1) bucket formulas match the per-buyer sums exactly, to the lamport.
            let raised = total_raised_lamports(cap, &b, &o, num, den).unwrap() as u128;
            let deposited = total_deposited_lamports(cap, &b, num, den).unwrap() as u128;
            assert_eq!(raised, to_project, "case {case}");
            assert_eq!(deposited, vault, "case {case}");
            assert_eq!(deposited - raised, paid_out, "case {case}");
            // The project never gets more than one lamport per buyer over the exact price.
            let exact_floor = (o.allocated as u128 * num as u128) / den as u128;
            assert!(
                to_project >= exact_floor && to_project <= exact_floor + phones as u128,
                "case {case}"
            );
        }
    }

    #[test]
    fn total_raised_worked_example() {
        // cap 1000, 1 unit = 3/2 lamports. Commits 100, 300, 1000x3, supply 2500 -> C* 700.
        let b = buckets_of(&[1, 3, 10, 10, 10]);
        let o = compute_split(1_000, 2_500, &b).unwrap();
        // 150 + 450 + 3 * 1050 = 3750
        assert_eq!(total_raised_lamports(1_000, &b, &o, 3, 2), Ok(3_750));
        assert_eq!(
            total_deposited_lamports(1_000, &b, 3, 2),
            Ok(150 + 450 + 3 * 1_500)
        );
        // Undersubscribed: raised == deposited.
        let u = compute_split(1_000, 1_000_000, &b).unwrap();
        assert_eq!(
            total_raised_lamports(1_000, &b, &u, 3, 2),
            total_deposited_lamports(1_000, &b, 3, 2)
        );
    }

    #[test]
    fn total_raised_rounds_each_capped_buyer_up() {
        // C* = 333 units at 3/2 lamports = 499.5 -> 500 each, three buyers.
        let b = buckets_of(&[10, 10, 10]);
        let o = compute_split(1_000, 1_000, &b).unwrap();
        assert_eq!(o.cap_star, 333);
        assert_eq!(total_raised_lamports(1_000, &b, &o, 3, 2), Ok(1_500));
    }

    // vested_amount: allocated 1_000_000, 25% at open, 100 s linear, open at t=1_000.
    const A: u64 = 1_000_000;

    #[test]
    fn vesting_before_open_is_zero() {
        assert_eq!(vested_amount(A, 2_500, 100, 1_000, 999), Ok(0));
        assert_eq!(vested_amount(A, 10_000, 0, 1_000, 999), Ok(0));
    }

    #[test]
    fn vesting_at_open_is_exact_tge() {
        assert_eq!(vested_amount(A, 2_500, 100, 1_000, 1_000), Ok(250_000));
    }

    #[test]
    fn vesting_midpoint_and_end() {
        assert_eq!(vested_amount(A, 2_500, 100, 1_000, 1_050), Ok(625_000));
        assert_eq!(vested_amount(A, 2_500, 100, 1_000, 1_099), Ok(992_500));
        assert_eq!(vested_amount(A, 2_500, 100, 1_000, 1_100), Ok(A));
        assert_eq!(vested_amount(A, 2_500, 100, 1_000, 9_999_999), Ok(A));
    }

    #[test]
    fn vesting_zero_and_full_tge() {
        assert_eq!(vested_amount(A, 0, 100, 1_000, 1_000), Ok(0));
        assert_eq!(vested_amount(A, 0, 100, 1_000, 1_010), Ok(100_000));
        assert_eq!(vested_amount(A, 10_000, 100, 1_000, 1_000), Ok(A));
    }

    #[test]
    fn vesting_zero_duration_unlocks_everything_at_open() {
        assert_eq!(vested_amount(A, 0, 0, 1_000, 1_000), Ok(A));
        assert_eq!(vested_amount(A, 0, 0, 1_000, 999), Ok(0));
    }

    #[test]
    fn vesting_rejects_bad_params() {
        assert_eq!(
            vested_amount(A, 10_001, 100, 0, 0),
            Err(SplitError::InvalidVesting)
        );
        assert_eq!(
            vested_amount(A, 0, -1, 0, 0),
            Err(SplitError::InvalidVesting)
        );
    }

    #[test]
    fn vesting_large_values_do_not_overflow_and_never_decrease() {
        let big = u64::MAX;
        let dur = i64::MAX / 2;
        let open = -(i64::MAX / 4);
        let mut last = 0u64;
        for step in 0..=64u32 {
            let now = open.saturating_add((dur / 64).saturating_mul(step as i64));
            let v = vested_amount(big, 3_333, dur, open, now).unwrap();
            assert!(v >= last && v <= big);
            last = v;
        }
        assert_eq!(vested_amount(big, 3_333, dur, open, i64::MAX), Ok(big));
        assert_eq!(vested_amount(big, 3_333, dur, i64::MIN, i64::MAX), Ok(big));
        // floor(a * (M - 1) / M) = a - ceil(a / M) = a - 3 for a = 2^64 - 1, M = 2^63 - 1.
        assert_eq!(
            vested_amount(big, 0, i64::MAX, 0, i64::MAX - 1),
            Ok(big - 3)
        );
    }

    #[test]
    fn isqrt_is_exact() {
        for n in 0u128..10_000 {
            let r = isqrt(n);
            assert!(r * r <= n && (r + 1) * (r + 1) > n, "n {n}");
        }
        assert_eq!(isqrt(u128::MAX), u64::MAX as u128);
        assert_eq!(isqrt(10_201), 101);
    }

    #[test]
    fn pool_opens_at_the_sale_price_and_coins_are_conserved() {
        let mut rng = Lcg(4242);
        for case in 0..5_000 {
            let cap = (1 + rng.below(500)) * 20;
            let (num, den) = (1 + rng.below(9), 2u64);
            if validate_params(cap, num, den).is_err() {
                continue;
            }
            let phones = 1 + rng.below(40) as usize;
            let levels: Vec<u8> = (0..phones).map(|_| 1 + rng.below(10) as u8).collect();
            let b = buckets_of(&levels);
            let demand: u64 = levels.iter().map(|&l| level_amount(cap, l).unwrap()).sum();
            let supply = 1 + rng.below(demand * 2 + 1);
            let bps = 1 + rng.below(10_000) as u16;
            let reserve = min_pool_coin_reserve(supply, bps) + rng.below(1_000);
            let o = compute_split(cap, supply, &b).unwrap();
            let raised = total_raised_lamports(cap, &b, &o, num, den).unwrap();
            let p = pool_plan(&o, raised, bps, reserve, num, den).unwrap();

            assert_eq!(p.pool_sol + p.creator_sol, raised, "case {case}");
            // Every coin the creator deposited is accounted for exactly once.
            assert_eq!(
                o.allocated as u128 + p.pool_coins as u128 + p.unsold_coins as u128,
                supply as u128 + reserve as u128,
                "case {case}"
            );
            // Price-matched coins never exceed pool_sol at the sale price.
            let matched = p.pool_coins - if o.oversubscribed { o.leftover } else { 0 };
            assert!(matched as u128 * num as u128 <= p.pool_sol as u128 * den as u128);
            // Matched = pool SOL at the sale price, capped by the reserve. The
            // minimum reserve can fall short only by per-buyer round-up lamports
            // (< 1 lamport per buyer), so the pool never opens below the sale price.
            let ideal = p.pool_sol as u128 * den as u128 / num as u128;
            assert_eq!(matched as u128, ideal.min(reserve as u128), "case {case}");
            assert!(
                ideal - matched as u128 <= (phones as u128 * den as u128).div_ceil(num as u128),
                "case {case}: shortfall beyond rounding"
            );
            if p.viable {
                assert!(isqrt(p.pool_sol as u128 * p.pool_coins as u128) > 100);
            }
        }
    }

    #[test]
    fn tiny_pool_is_not_viable() {
        let b = buckets_of(&[1]);
        let o = compute_split(10, 1_000, &b).unwrap(); // 1 unit sold
        let raised = total_raised_lamports(10, &b, &o, 2, 1).unwrap(); // 2 lamports
        let p = pool_plan(&o, raised, 5_000, 10, 2, 1).unwrap();
        assert!(!p.viable);
        assert_eq!(
            pool_plan(&o, raised, 0, 10, 2, 1),
            Err(SplitError::InvalidPoolShare)
        );
    }

    #[test]
    fn vesting_is_monotonic_on_random_inputs() {
        let mut rng = Lcg(77);
        for _ in 0..5_000 {
            let a = rng.next();
            let bps = rng.below(10_001) as u16;
            let dur = rng.below(1_000_000) as i64;
            let open = rng.below(1_000_000) as i64;
            let t1 = open - 10 + rng.below(dur as u64 + 20) as i64;
            let t2 = t1 + rng.below(1_000) as i64;
            let v1 = vested_amount(a, bps, dur, open, t1).unwrap();
            let v2 = vested_amount(a, bps, dur, open, t2).unwrap();
            assert!(v1 <= v2 && v2 <= a);
            if t1 >= open {
                assert!(v1 >= (a as u128 * bps as u128 / 10_000) as u64);
            }
        }
    }
}
