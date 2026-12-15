use anchor_lang::prelude::*;
use stirps_core::{mint::MintError, pass::PassError, sgt::SgtError, split::SplitError};

#[error_code]
pub enum StirpsError {
    #[msg("Launch parameters are invalid")]
    InvalidParams,
    #[msg("Per-phone cap must be a non-zero multiple of 10")]
    InvalidCap,
    #[msg("One commit level must cost a whole number of lamports")]
    PriceNotExact,
    #[msg("Price is invalid")]
    InvalidPrice,
    #[msg("Window end must be after window start and in the future")]
    InvalidWindow,
    #[msg("Pool share must be 1..=10000 basis points")]
    InvalidPoolShare,
    #[msg("Vesting settings are invalid")]
    InvalidVesting,
    #[msg("Pool coin reserve is too small for a full sale at the sale price")]
    PoolReserveTooSmall,
    #[msg("Pool lamport reserve is below the minimum Raydium needs")]
    PoolLamportReserveTooSmall,
    #[msg("Commit level must be 1..=10")]
    InvalidLevel,
    #[msg("The commit window is not open")]
    WindowNotOpen,
    #[msg("The commit window has not ended")]
    WindowNotEnded,
    #[msg("The launch is not in the right state for this")]
    WrongState,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("Nothing to claim yet")]
    NothingToClaim,
    #[msg("Not the launch creator")]
    NotCreator,
    #[msg("Not the commit owner")]
    NotCommitOwner,
    #[msg("Account does not match the launch")]
    AccountMismatch,
    #[msg("Raydium account does not match the verified address")]
    RaydiumAccountMismatch,
    #[msg("Pool state account is already in use")]
    PoolStateInUse,
    #[msg("Commit still has coins or lamports to collect")]
    CommitNotSettled,

    // SGT
    #[msg("SGT mint is not owned by Token-2022")]
    SgtNotToken2022,
    #[msg("Not a Seeker Genesis Token mint")]
    SgtNotAMint,
    #[msg("SGT mint is not initialized")]
    SgtMintNotInitialized,
    #[msg("Mint is not in the Seeker Genesis Token group")]
    SgtNotInGroup,
    #[msg("SGT metadata pointer is wrong")]
    SgtWrongMetadataPointer,
    #[msg("SGT group member mint does not match")]
    SgtMemberMintMismatch,
    #[msg("Not a Token-2022 token account")]
    SgtNotATokenAccount,
    #[msg("Token account holds a different mint")]
    SgtWrongMint,
    #[msg("SGT token account belongs to someone else")]
    SgtWrongOwner,
    #[msg("Buyer does not hold this SGT")]
    SgtNotHeld,
    #[msg("SGT token account is not initialized")]
    SgtAccountNotInitialized,

    // Pass
    #[msg("Ed25519 instruction is malformed")]
    PassMalformed,
    #[msg("Pass must carry exactly one signature")]
    PassSignatureCount,
    #[msg("Pass data must live in the Ed25519 instruction itself")]
    PassCrossInstruction,
    #[msg("Pass was not signed by the pass signer")]
    PassWrongSigner,
    #[msg("Pass message does not match this commit")]
    PassWrongMessage,
    #[msg("Pass has expired")]
    PassExpired,
    #[msg("The instruction before commit must be the Ed25519 pass check")]
    PassMissing,

    // Launch coin
    #[msg("Launch coin is not a valid mint")]
    CoinNotAMint,
    #[msg("Launch coin mint is not initialized")]
    CoinNotInitialized,
    #[msg("Launch coin must have no mint authority (fixed supply)")]
    CoinHasMintAuthority,
    #[msg("Launch coin must have no freeze authority")]
    CoinHasFreezeAuthority,
    #[msg("Launch coin has a Token-2022 extension that is not allowed")]
    CoinExtensionNotAllowed,
    #[msg("Launch coin extension data is malformed")]
    CoinMalformed,
}

impl From<SplitError> for StirpsError {
    fn from(e: SplitError) -> Self {
        match e {
            SplitError::ZeroCap | SplitError::CapNotDivisibleBy10 => StirpsError::InvalidCap,
            SplitError::InvalidLevel => StirpsError::InvalidLevel,
            SplitError::InvalidPrice => StirpsError::InvalidPrice,
            SplitError::PriceNotExactPerLevel => StirpsError::PriceNotExact,
            SplitError::Overflow | SplitError::DepositBelowCost => StirpsError::Overflow,
            SplitError::InvalidVesting => StirpsError::InvalidVesting,
            SplitError::InvalidPoolShare => StirpsError::InvalidPoolShare,
        }
    }
}

impl From<SgtError> for StirpsError {
    fn from(e: SgtError) -> Self {
        match e {
            SgtError::NotToken2022 => StirpsError::SgtNotToken2022,
            SgtError::NotAMint => StirpsError::SgtNotAMint,
            SgtError::MintNotInitialized => StirpsError::SgtMintNotInitialized,
            SgtError::NotInSgtGroup => StirpsError::SgtNotInGroup,
            SgtError::WrongMetadataPointer => StirpsError::SgtWrongMetadataPointer,
            SgtError::MemberMintMismatch => StirpsError::SgtMemberMintMismatch,
            SgtError::NotATokenAccount => StirpsError::SgtNotATokenAccount,
            SgtError::WrongMint => StirpsError::SgtWrongMint,
            SgtError::WrongOwner => StirpsError::SgtWrongOwner,
            SgtError::NotHeld => StirpsError::SgtNotHeld,
            SgtError::AccountNotInitialized => StirpsError::SgtAccountNotInitialized,
        }
    }
}

impl From<PassError> for StirpsError {
    fn from(e: PassError) -> Self {
        match e {
            PassError::Malformed => StirpsError::PassMalformed,
            PassError::SignatureCount => StirpsError::PassSignatureCount,
            PassError::CrossInstructionData => StirpsError::PassCrossInstruction,
            PassError::WrongSigner => StirpsError::PassWrongSigner,
            PassError::WrongMessage => StirpsError::PassWrongMessage,
            PassError::Expired => StirpsError::PassExpired,
        }
    }
}

impl From<MintError> for StirpsError {
    fn from(e: MintError) -> Self {
        match e {
            MintError::NotAMint => StirpsError::CoinNotAMint,
            MintError::NotInitialized => StirpsError::CoinNotInitialized,
            MintError::HasMintAuthority => StirpsError::CoinHasMintAuthority,
            MintError::HasFreezeAuthority => StirpsError::CoinHasFreezeAuthority,
            MintError::ExtensionNotAllowed => StirpsError::CoinExtensionNotAllowed,
            MintError::Malformed => StirpsError::CoinMalformed,
        }
    }
}

/// `?`-friendly conversion from any core error into an Anchor error.
pub trait CoreResultExt<T> {
    fn core(self) -> Result<T>;
}

impl<T, E: Into<StirpsError>> CoreResultExt<T> for core::result::Result<T, E> {
    fn core(self) -> Result<T> {
        self.map_err(|e| {
            let code: StirpsError = e.into();
            error!(code)
        })
    }
}
