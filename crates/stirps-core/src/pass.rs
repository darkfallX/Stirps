//! Devnet pass: the signed message and the Ed25519 instruction check.
//!
//! SGTs only exist on mainnet. On devnet the server checks the buyer's SGT on
//! mainnet (or redeems a one-time judge code) and signs a short pass. The
//! commit instruction then requires that the instruction just before it is an
//! Ed25519 signature check over exactly this pass.
//!
//! The program code that uses this module is compiled only with the
//! `devnet-pass` feature. The mainnet build checks the SGT directly.
//!
//! What this module guarantees, given the Ed25519 instruction's data:
//! - exactly one signature;
//! - signature, public key and message all live inside that same instruction
//!   (every `*_instruction_index` is `u16::MAX`), so offsets can't point at
//!   bytes in another instruction;
//! - the public key is the configured pass signer;
//! - the signed message is byte-for-byte the expected pass.
//!
//! The runtime's Ed25519 precompile verifies the signature itself; the program
//! must also confirm (via the instructions sysvar) that the instruction it
//! read really is the Ed25519 program's.

/// Domain tag for a pass backed by a mainnet Seeker Genesis Token.
pub const SEEKER_PASS_TAG: &[u8; 14] = b"STIRPS_PASS_V1";
/// Domain tag for a devnet-only judge pass (one-time code, no SGT).
pub const JUDGE_PASS_TAG: &[u8; 15] = b"STIRPS_JUDGE_V1";
/// Prefix hashed with a judge code to make its pseudo-mint (done by the server).
pub const JUDGE_MINT_PREFIX: &[u8; 17] = b"STIRPS_JUDGE_MINT";

/// Cluster tags signed into every pass, so a pass can't cross clusters.
pub const CLUSTER_LOCALNET: u8 = 0;
pub const CLUSTER_DEVNET: u8 = 1;

/// Which kind of pass.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PassKind {
    Seeker,
    Judge,
}

impl PassKind {
    fn tag(self) -> &'static [u8] {
        match self {
            PassKind::Seeker => SEEKER_PASS_TAG,
            PassKind::Judge => JUDGE_PASS_TAG,
        }
    }
}

/// Largest pass message: 15 (judge tag) + 32 + 1 + 32 + 32 + 32 + 8.
pub const MAX_PASS_MSG_LEN: usize = 15 + 32 + 1 + 32 * 3 + 8;

/// The fields signed into a pass.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PassFields {
    pub kind: PassKind,
    pub program_id: [u8; 32],
    pub cluster: u8,
    pub launch: [u8; 32],
    pub buyer: [u8; 32],
    /// The SGT mint (Seeker pass) or the judge pseudo-mint (Judge pass).
    /// The commit record is seeded by this value.
    pub mint: [u8; 32],
    /// Unix seconds after which the pass is refused.
    pub expiry: i64,
}

/// A pass message in a fixed buffer (no allocation).
#[derive(Debug, Clone, Copy)]
pub struct PassMessage {
    buf: [u8; MAX_PASS_MSG_LEN],
    len: usize,
}

impl PassMessage {
    pub fn as_bytes(&self) -> &[u8] {
        &self.buf[..self.len]
    }
}

/// `tag ‖ program_id ‖ cluster ‖ launch ‖ buyer ‖ mint ‖ expiry_i64_le`.
pub fn pass_message(f: &PassFields) -> PassMessage {
    let mut buf = [0u8; MAX_PASS_MSG_LEN];
    let mut at = 0;
    let mut put = |bytes: &[u8]| {
        buf[at..at + bytes.len()].copy_from_slice(bytes);
        at += bytes.len();
    };
    put(f.kind.tag());
    put(&f.program_id);
    put(&[f.cluster]);
    put(&f.launch);
    put(&f.buyer);
    put(&f.mint);
    put(&f.expiry.to_le_bytes());
    PassMessage { buf, len: at }
}

/// Why a pass was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PassError {
    /// The Ed25519 instruction data is too short or an offset is out of range.
    Malformed,
    /// Not exactly one signature.
    SignatureCount,
    /// An `*_instruction_index` is not `u16::MAX` (data in another instruction).
    CrossInstructionData,
    /// The signing key is not the configured pass signer.
    WrongSigner,
    /// The signed message is not the expected pass.
    WrongMessage,
    /// The pass has expired.
    Expired,
}

/// Layout of the Ed25519 precompile instruction data.
const HEADER_LEN: usize = 2; // num_signatures: u8, padding: u8
const OFFSETS_LEN: usize = 14; // seven u16 fields
const PUBKEY_LEN: usize = 32;
const SIGNATURE_LEN: usize = 64;
const THIS_INSTRUCTION: u16 = u16::MAX;

fn read_u16(data: &[u8], at: usize) -> Result<u16, PassError> {
    let b = data.get(at..at + 2).ok_or(PassError::Malformed)?;
    Ok(u16::from_le_bytes([b[0], b[1]]))
}

fn slice(data: &[u8], offset: u16, len: usize) -> Result<&[u8], PassError> {
    let start = offset as usize;
    data.get(start..start.checked_add(len).ok_or(PassError::Malformed)?)
        .ok_or(PassError::Malformed)
}

/// Checks the data of an Ed25519 precompile instruction against the expected
/// signer and pass message. Returns `Ok(())` only if every rule holds.
pub fn verify_ed25519_instruction(
    ix_data: &[u8],
    expected_signer: &[u8; 32],
    expected_message: &[u8],
) -> Result<(), PassError> {
    if ix_data.len() < HEADER_LEN + OFFSETS_LEN {
        return Err(PassError::Malformed);
    }
    if ix_data[0] != 1 {
        return Err(PassError::SignatureCount);
    }
    let o = HEADER_LEN;
    let signature_offset = read_u16(ix_data, o)?;
    let signature_ix = read_u16(ix_data, o + 2)?;
    let pubkey_offset = read_u16(ix_data, o + 4)?;
    let pubkey_ix = read_u16(ix_data, o + 6)?;
    let message_offset = read_u16(ix_data, o + 8)?;
    let message_size = read_u16(ix_data, o + 10)?;
    let message_ix = read_u16(ix_data, o + 12)?;

    if signature_ix != THIS_INSTRUCTION
        || pubkey_ix != THIS_INSTRUCTION
        || message_ix != THIS_INSTRUCTION
    {
        return Err(PassError::CrossInstructionData);
    }
    // The signature bytes must exist in this instruction (the precompile reads them).
    slice(ix_data, signature_offset, SIGNATURE_LEN)?;
    let pubkey = slice(ix_data, pubkey_offset, PUBKEY_LEN)?;
    if pubkey != expected_signer {
        return Err(PassError::WrongSigner);
    }
    let message = slice(ix_data, message_offset, message_size as usize)?;
    if message != expected_message {
        return Err(PassError::WrongMessage);
    }
    Ok(())
}

/// Refuses a pass whose expiry is not in the future.
pub fn check_expiry(expiry: i64, now_unix: i64) -> Result<(), PassError> {
    if expiry > now_unix {
        Ok(())
    } else {
        Err(PassError::Expired)
    }
}

/// Builds Ed25519 instruction data in the standard single-signature layout
/// (offsets header, then pubkey, signature, message). Used by tests and by
/// clients that assemble the instruction themselves.
#[cfg(test)]
pub fn build_ed25519_instruction_data(
    pubkey: &[u8; 32],
    signature: &[u8; 64],
    message: &[u8],
) -> Vec<u8> {
    let start = HEADER_LEN + OFFSETS_LEN;
    let pubkey_offset = start as u16;
    let signature_offset = (start + PUBKEY_LEN) as u16;
    let message_offset = (start + PUBKEY_LEN + SIGNATURE_LEN) as u16;
    let mut d = vec![1u8, 0u8];
    for v in [
        signature_offset,
        THIS_INSTRUCTION,
        pubkey_offset,
        THIS_INSTRUCTION,
        message_offset,
        message.len() as u16,
        THIS_INSTRUCTION,
    ] {
        d.extend_from_slice(&v.to_le_bytes());
    }
    d.extend_from_slice(pubkey);
    d.extend_from_slice(signature);
    d.extend_from_slice(message);
    d
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIGNER: [u8; 32] = [7; 32];
    const SIG: [u8; 64] = [9; 64];

    fn fields() -> PassFields {
        PassFields {
            kind: PassKind::Seeker,
            program_id: [1; 32],
            cluster: CLUSTER_DEVNET,
            launch: [2; 32],
            buyer: [3; 32],
            mint: [4; 32],
            expiry: 1_800_000_000,
        }
    }

    fn set_u16(d: &mut [u8], at: usize, v: u16) {
        d[at..at + 2].copy_from_slice(&v.to_le_bytes());
    }

    #[test]
    fn message_layout_is_exact() {
        let m = pass_message(&fields());
        let b = m.as_bytes();
        assert_eq!(b.len(), 14 + 32 + 1 + 32 * 3 + 8);
        assert_eq!(&b[..14], b"STIRPS_PASS_V1");
        assert_eq!(&b[14..46], &[1; 32]);
        assert_eq!(b[46], CLUSTER_DEVNET);
        assert_eq!(&b[47..79], &[2; 32]);
        assert_eq!(&b[79..111], &[3; 32]);
        assert_eq!(&b[111..143], &[4; 32]);
        assert_eq!(&b[143..], &1_800_000_000i64.to_le_bytes());

        let j = pass_message(&PassFields {
            kind: PassKind::Judge,
            ..fields()
        });
        assert_eq!(j.as_bytes().len(), MAX_PASS_MSG_LEN);
        assert_eq!(&j.as_bytes()[..15], b"STIRPS_JUDGE_V1");
    }

    #[test]
    fn valid_pass_is_accepted() {
        let m = pass_message(&fields());
        let d = build_ed25519_instruction_data(&SIGNER, &SIG, m.as_bytes());
        assert_eq!(
            verify_ed25519_instruction(&d, &SIGNER, m.as_bytes()),
            Ok(())
        );
    }

    #[test]
    fn every_signed_field_matters() {
        let good = fields();
        let d = build_ed25519_instruction_data(&SIGNER, &SIG, pass_message(&good).as_bytes());
        let variants = [
            PassFields {
                kind: PassKind::Judge,
                ..good
            },
            PassFields {
                program_id: [9; 32],
                ..good
            },
            PassFields {
                cluster: CLUSTER_LOCALNET,
                ..good
            },
            PassFields {
                launch: [9; 32],
                ..good
            },
            PassFields {
                buyer: [9; 32],
                ..good
            },
            PassFields {
                mint: [9; 32],
                ..good
            },
            PassFields {
                expiry: good.expiry + 1,
                ..good
            },
        ];
        for v in variants {
            let expected = pass_message(&v);
            assert_eq!(
                verify_ed25519_instruction(&d, &SIGNER, expected.as_bytes()),
                Err(PassError::WrongMessage),
                "{v:?}"
            );
        }
    }

    #[test]
    fn judge_pass_cannot_stand_in_for_a_seeker_pass() {
        let judge = pass_message(&PassFields {
            kind: PassKind::Judge,
            ..fields()
        });
        let seeker = pass_message(&fields());
        let d = build_ed25519_instruction_data(&SIGNER, &SIG, judge.as_bytes());
        assert_eq!(
            verify_ed25519_instruction(&d, &SIGNER, seeker.as_bytes()),
            Err(PassError::WrongMessage)
        );
    }

    #[test]
    fn wrong_signer_is_refused() {
        let m = pass_message(&fields());
        let d = build_ed25519_instruction_data(&[8; 32], &SIG, m.as_bytes());
        assert_eq!(
            verify_ed25519_instruction(&d, &SIGNER, m.as_bytes()),
            Err(PassError::WrongSigner)
        );
    }

    #[test]
    fn data_from_another_instruction_is_refused() {
        let m = pass_message(&fields());
        // signature, pubkey, message instruction index fields sit at 4, 8, 14.
        for at in [4usize, 8, 14] {
            for idx in [0u16, 1, 2, u16::MAX - 1] {
                let mut d = build_ed25519_instruction_data(&SIGNER, &SIG, m.as_bytes());
                set_u16(&mut d, at, idx);
                assert_eq!(
                    verify_ed25519_instruction(&d, &SIGNER, m.as_bytes()),
                    Err(PassError::CrossInstructionData),
                    "field at {at} = {idx}"
                );
            }
        }
    }

    #[test]
    fn signature_count_must_be_one() {
        let m = pass_message(&fields());
        for n in [0u8, 2, 255] {
            let mut d = build_ed25519_instruction_data(&SIGNER, &SIG, m.as_bytes());
            d[0] = n;
            assert_eq!(
                verify_ed25519_instruction(&d, &SIGNER, m.as_bytes()),
                Err(PassError::SignatureCount)
            );
        }
    }

    #[test]
    fn truncated_or_out_of_range_data_is_malformed() {
        let m = pass_message(&fields());
        let d = build_ed25519_instruction_data(&SIGNER, &SIG, m.as_bytes());
        for cut in [0, 1, 15, 16, 40, d.len() - 1] {
            assert!(
                verify_ed25519_instruction(&d[..cut], &SIGNER, m.as_bytes()).is_err(),
                "cut {cut}"
            );
        }
        // message size pointing past the end
        let mut big = d.clone();
        set_u16(&mut big, 12, u16::MAX);
        assert_eq!(
            verify_ed25519_instruction(&big, &SIGNER, m.as_bytes()),
            Err(PassError::Malformed)
        );
        // offsets pointing past the end
        for at in [2usize, 6, 10] {
            let mut o = d.clone();
            set_u16(&mut o, at, u16::MAX);
            assert_eq!(
                verify_ed25519_instruction(&o, &SIGNER, m.as_bytes()),
                Err(PassError::Malformed),
                "at {at}"
            );
        }
    }

    #[test]
    fn shorter_signed_message_is_refused() {
        // A signature over a prefix of the pass must not pass.
        let m = pass_message(&fields());
        let d =
            build_ed25519_instruction_data(&SIGNER, &SIG, &m.as_bytes()[..m.as_bytes().len() - 8]);
        assert_eq!(
            verify_ed25519_instruction(&d, &SIGNER, m.as_bytes()),
            Err(PassError::WrongMessage)
        );
    }

    /// Cross-language parity vector. The server (server/test/pass.test.ts)
    /// asserts the same hex for the same inputs, so the TypeScript pass signer
    /// and the on-chain check can never drift apart.
    /// program = muLcbAs1…, launch = 4Nd1mBQt…, buyer = D2ehKLUQ…,
    /// mint = SGT 5mXbkqKz…, judge pseudo-mint = sha256("STIRPS_JUDGE_MINT" ‖ "judge-demo-code-1").
    #[test]
    fn cross_language_test_vectors() {
        const PROGRAM: [u8; 32] = [
            11, 128, 188, 11, 150, 189, 188, 15, 217, 222, 171, 151, 235, 47, 23, 169, 164, 81,
            251, 8, 174, 163, 215, 71, 147, 48, 55, 147, 96, 126, 71, 220,
        ];
        const LAUNCH: [u8; 32] = [
            50, 28, 250, 90, 221, 24, 94, 136, 147, 165, 253, 136, 1, 62, 196, 215, 225, 34, 222,
            212, 99, 84, 202, 223, 245, 13, 149, 99, 149, 231, 91, 96,
        ];
        const BUYER: [u8; 32] = [
            178, 184, 114, 39, 162, 14, 253, 232, 26, 230, 247, 219, 32, 90, 78, 152, 113, 225,
            136, 144, 188, 122, 137, 159, 2, 66, 250, 235, 139, 55, 219, 48,
        ];
        const MINT: [u8; 32] = [
            70, 214, 230, 231, 167, 182, 90, 154, 122, 33, 195, 120, 155, 59, 6, 25, 160, 31, 66,
            141, 51, 184, 199, 126, 163, 171, 225, 152, 85, 28, 82, 184,
        ];
        const PSEUDO_MINT: [u8; 32] = [
            1, 40, 16, 179, 25, 32, 154, 251, 167, 254, 96, 64, 15, 5, 225, 113, 110, 210, 129,
            227, 182, 92, 82, 237, 170, 159, 27, 225, 160, 243, 103, 121,
        ];
        fn hex(b: &[u8]) -> String {
            b.iter().map(|x| format!("{x:02x}")).collect()
        }
        let base = PassFields {
            kind: PassKind::Seeker,
            program_id: PROGRAM,
            cluster: CLUSTER_DEVNET,
            launch: LAUNCH,
            buyer: BUYER,
            mint: MINT,
            expiry: 1_797_200_000,
        };
        assert_eq!(
            hex(pass_message(&base).as_bytes()),
            "5354495250535f504153535f56310b80bc0b96bdbc0fd9deab97eb2f17a9a451fb08aea3d74793303793607e47dc01321cfa5add185e8893a5fd88013ec4d7e122ded46354cadff50d956395e75b60b2b87227a20efde81ae6f7db205a4e9871e18890bc7a899f0242faeb8b37db3046d6e6e7a7b65a9a7a21c3789b3b0619a01f428d33b8c77ea3abe198551c52b880181f6b00000000"
        );
        let judge = PassFields {
            kind: PassKind::Judge,
            mint: PSEUDO_MINT,
            ..base
        };
        assert_eq!(
            hex(pass_message(&judge).as_bytes()),
            "5354495250535f4a554447455f56310b80bc0b96bdbc0fd9deab97eb2f17a9a451fb08aea3d74793303793607e47dc01321cfa5add185e8893a5fd88013ec4d7e122ded46354cadff50d956395e75b60b2b87227a20efde81ae6f7db205a4e9871e18890bc7a899f0242faeb8b37db30012810b319209afba7fe60400f05e1716ed281e3b65c52edaa9f1be1a0f3677980181f6b00000000"
        );
    }

    #[test]
    fn expiry_is_strict() {
        assert_eq!(check_expiry(100, 99), Ok(()));
        assert_eq!(check_expiry(100, 100), Err(PassError::Expired));
        assert_eq!(check_expiry(100, 101), Err(PassError::Expired));
    }
}
