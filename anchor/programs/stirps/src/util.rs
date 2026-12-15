use anchor_lang::prelude::*;
use anchor_lang::system_program;

/// Moves lamports between accounts with a System Program transfer.
/// `from` must be a data-less, system-owned account (a wallet or a Stirps
/// PDA such as `sol_vault` / `pool_payer`); pass its seeds when it is a PDA.
pub fn sol_transfer<'info>(
    system_program_info: &AccountInfo<'info>,
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    lamports: u64,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    if lamports == 0 {
        return Ok(());
    }
    let ctx = CpiContext::new(
        system_program_info.key(),
        system_program::Transfer {
            from: from.clone(),
            to: to.clone(),
        },
    )
    .with_signer(signer_seeds);
    system_program::transfer(ctx, lamports)
}

/// Current unix time from the Clock sysvar.
pub fn now() -> Result<i64> {
    Ok(Clock::get()?.unix_timestamp)
}
