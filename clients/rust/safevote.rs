//! No Cargo dependencies. Link the host library with -L native=build.
use std::os::raw::c_int;
use std::{ptr, slice};

#[link(name = "safevote")]
unsafe extern "C" {
    fn safevote_decode_log_entry_v1(
        entry: *const u8, entry_len: usize, output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_recorded_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_tally_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_open_tally_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_disposition_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_receipt_lookup_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_open_receipt_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_amended_receipt_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_definition_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_opening_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_admissions_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_check_pending_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_check_pending_pair_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_observer_history_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_assess_observer_history_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_amended_canvass_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_amended_tally_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_amended_ballot_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        evidence: *const u8, evidence_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_agreement_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        left: *const u8, left_len: usize,
        right: *const u8, right_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_amended_agreement_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        left: *const u8, left_len: usize,
        right: *const u8, right_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_agreement_report_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        left: *const u8, left_len: usize,
        right: *const u8, right_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_amended_agreement_report_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        left: *const u8, left_len: usize,
        right: *const u8, right_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_review_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        policy: *const u8, policy_len: usize,
        left: *const u8, left_len: usize,
        right: *const u8, right_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_verify_extension_v1(
        mode: u32,
        definition_pin: *const u8, definition_pin_len: usize,
        election_code: *const u8, election_code_len: usize,
        earlier: *const u8, earlier_len: usize,
        later: *const u8, later_len: usize,
        output: *mut *mut u8, size: *mut usize,
    ) -> c_int;
    fn safevote_free_v1(output: *mut u8);
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Mode {
    Test,
    Live,
}

impl Mode {
    fn code(self) -> u32 {
        match self {
            Mode::Test => 0,
            Mode::Live => 1,
        }
    }
}

/// Decode one canonical public log entry (up to 65,535 bytes).
/// Returns UTF-8 JSON with the exact public fields or a Lean refusal.
/// Decoding alone does not authenticate the entry. Transport failures are Err.
pub fn decode_log_entry(entry: &[u8]) -> Result<Vec<u8>, c_int> {
    let mut output = ptr::null_mut();
    let mut size = 0;
    // SAFETY: the input is borrowed and both output slots are writable.
    let status = unsafe {
        safevote_decode_log_entry_v1(entry.as_ptr(), entry.len(), &mut output, &mut size)
    };
    // SAFETY: a successful v1 call transferred this buffer and its length.
    unsafe { response(status, output, size) }
}

/// Check public recording evidence against an independently chosen mode and pins.
/// Returns UTF-8 `recorded <tracker> <root> <index>` or `refuse <code>` without
/// a newline. Transport failures are Err. Recording does not establish counting.
pub fn verify_recorded(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_recorded_v1)
}

/// Verify public SVT1 evidence with independently authenticated mode and pins.
/// Returns the exact UTF-8 JSON report or `refuse <code>` without a newline.
/// Transport failures are Err.
pub fn verify_tally(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_tally_v1)
}

/// Maximum size of a combined SVU1 tally packet accepted by the native verifier.
pub const SAFEVOTE_MAX_OPEN_TALLY_BYTES_V1: usize = 82 * 1024 * 1024;

/// Verify the combined SVU1 evidence against both trusted pins in test mode.
/// Returns the Lean JSON report of open contests or the exact refusal bytes.
pub fn verify_open_tally(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_open_tally_v1)
}

/// Verify one test SVT1 packet and report each ballot in log order.
/// Returns exact JSON or `refuse <code>`. Live mode is refused.
pub fn verify_disposition(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_disposition_v1)
}

/// Look up a private receipt in a recounted test SVT1 record under independent pins.
/// Supply the 32-byte tracker and four-byte big-endian revision followed by the SVT1 packet.
pub fn verify_receipt_lookup(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_receipt_lookup_v1)
}

/// Check the private tracker and revision against a complete SVU1 test tally.
pub fn verify_open_receipt(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_open_receipt_v1)
}

/// Replay SVX1 for the supplied tracker and revision under the independent pins.
pub fn verify_amended_receipt(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_amended_receipt_v1)
}

/// Verify the witnessed pre-close definition history with independent pins.
pub fn verify_definition(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_definition_v1)
}

/// Verify SVO1 opening evidence. Returns exact JSON or `refuse <code>`.
/// A valid report can describe an incomplete opening. Inspect `quorum`.
pub fn verify_opening(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_opening_v1)
}

/// Verify every pre-close admission. Retained parts do not establish counting.
pub fn verify_admissions(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_admissions_v1)
}

/// Compare a private saved test submission with one witnessed history locally.
/// Supply the saved size (u32 BE), root and tracker (32 bytes each), SVB1
/// length (u32 BE), SVB1 and SVA1 remainder. Each packet is at most 16 MiB.
/// Returns the exact JSON report or `refuse <code>`. A status of `pending`,
/// `exact` or `occupied` describes only this slot in the supplied history.
/// Transport failures return `Err`.
/// Never send the private request to a server. Live mode is refused.
pub fn check_pending(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_check_pending_v1)
}

/// Compare a private saved test submission locally with two witnessed histories.
/// After the same header and framed ballot as `check_pending`, supply a u32 BE
/// length and first SVA1, then the second SVA1. Returns both findings and
/// their relation or a refusal. No freshness or counting claim.
pub fn check_pending_pair(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_check_pending_pair_v1)
}

/// Authenticate an observer's signed history for a test election.
/// Prefix the SVJ1 file with the 32 raw bytes of the independently trusted
/// observer code. The JSON reply does not establish freshness or independence.
/// Live mode returns `refuse invalid-arguments`.
pub fn verify_observer_history(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_observer_history_v1)
}

/// Test mode only. Prepend now, maximum age and future skew in seconds
/// (three big-endian u64 values) to the observer verification request.
/// Each value must be at most 2^53 - 1. Recency covers both the signed
/// collection time and a witness quorum. A newer record may still exist.
pub fn assess_observer_history(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_assess_observer_history_v1)
}

/// Verify both closes and the selected ballots. This does not verify tally totals.
pub fn verify_amended_canvass(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_amended_canvass_v1)
}

/// Verify the witnessed tally after election rule changes, including both closes.
pub fn verify_amended_tally(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_amended_tally_v1)
}

/// Verify a signed ballot in its amended state. This does not establish counting.
pub fn verify_amended_ballot(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pinned(mode, definition_pin, election_code, evidence, safevote_verify_amended_ballot_v1)
}

type PinnedOperation = unsafe extern "C" fn(
    u32, *const u8, usize, *const u8, usize, *const u8, usize,
    *mut *mut u8, *mut usize,
) -> c_int;

fn verify_pinned(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
    operation: PinnedOperation,
) -> Result<Vec<u8>, c_int> {
    let mut output = ptr::null_mut();
    let mut size = 0;
    // SAFETY: all inputs are borrowed for this call and both output slots are writable.
    let status = unsafe {
        operation(
            mode.code(),
            definition_pin.as_ptr(), definition_pin.len(),
            election_code.as_ptr(), election_code.len(),
            evidence.as_ptr(), evidence.len(),
            &mut output, &mut size,
        )
    };
    // SAFETY: the native call above follows the v1 response ownership contract.
    unsafe { response(status, output, size) }
}

/// Replay two SVT1 packets under one mode and pin pair. Returns the exact
/// UTF-8 `agreed <rootHex> <size>` or `refuse <code>`. A match establishes
/// neither freshness nor source independence.
pub fn verify_agreement(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    left: &[u8],
    right: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pair(mode, definition_pin, election_code, left, right, safevote_verify_agreement_v1)
}

/// Replay two SVX1 packets under one mode and pin pair. Returns the exact
/// UTF-8 `agreed <rootHex> <size>` or `refuse <code>`. A match establishes
/// neither freshness nor source independence.
pub fn verify_amended_agreement(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    left: &[u8],
    right: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pair(mode, definition_pin, election_code, left, right, safevote_verify_amended_agreement_v1)
}

/// Replay two SVT1 packets under one mode and pin pair. Returns the exact
/// UTF-8 JSON report or `refuse <code>`. A match establishes
/// neither freshness nor source independence.
pub fn verify_agreement_report(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    left: &[u8],
    right: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pair(mode, definition_pin, election_code, left, right, safevote_verify_agreement_report_v1)
}

/// Replay two SVX1 packets under one mode and pin pair. Returns the exact
/// UTF-8 JSON report or `refuse <code>`. A match establishes
/// neither freshness nor source independence.
pub fn verify_amended_agreement_report(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    left: &[u8],
    right: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pair(mode, definition_pin, election_code, left, right, safevote_verify_amended_agreement_report_v1)
}

/// Apply an external SVR1 policy. Inspect "satisfied" even on a JSON reply.
pub fn verify_review(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    policy: &[u8],
    left: &[u8],
    right: &[u8],
) -> Result<Vec<u8>, c_int> {
    let mut output = ptr::null_mut();
    let mut size = 0;
    // SAFETY: all five inputs outlive this call and both output slots are writable.
    let status = unsafe {
        safevote_verify_review_v1(
            mode.code(),
            definition_pin.as_ptr(), definition_pin.len(),
            election_code.as_ptr(), election_code.len(),
            policy.as_ptr(), policy.len(),
            left.as_ptr(), left.len(),
            right.as_ptr(), right.len(),
            &mut output, &mut size,
        )
    };
    // SAFETY: the review call uses the v1 copy-and-free ownership contract.
    unsafe { response(status, output, size) }
}

/// Replay both recordings. Equal logs are consistent. No freshness claim.
pub fn verify_extension(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    earlier: &[u8],
    later: &[u8],
) -> Result<Vec<u8>, c_int> {
    verify_pair(mode, definition_pin, election_code, earlier, later, safevote_verify_extension_v1)
}

type PairOperation = unsafe extern "C" fn(
    u32, *const u8, usize, *const u8, usize, *const u8, usize, *const u8, usize,
    *mut *mut u8, *mut usize,
) -> c_int;

fn verify_pair(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    left: &[u8],
    right: &[u8],
    operation: PairOperation,
) -> Result<Vec<u8>, c_int> {
    let mut output = ptr::null_mut();
    let mut size = 0;
    // SAFETY: every input is borrowed for this call and both output slots are writable.
    let status = unsafe {
        operation(
            mode.code(),
            definition_pin.as_ptr(), definition_pin.len(),
            election_code.as_ptr(), election_code.len(),
            left.as_ptr(), left.len(),
            right.as_ptr(), right.len(),
            &mut output, &mut size,
        )
    };
    // SAFETY: the native call above follows the v1 response ownership contract.
    unsafe { response(status, output, size) }
}

/// Match the verified recording to a tracker saved separately by the voter.
pub fn verify_my_recording(
    mode: Mode,
    definition_pin: &[u8; 32],
    election_code: &[u8; 32],
    evidence: &[u8],
    saved_tracker: &[u8; 32],
) -> Result<Vec<u8>, c_int> {
    let reply = verify_recorded(mode, definition_pin, election_code, evidence)?;
    if reply.starts_with(b"recorded ") {
        let expected: String = saved_tracker.iter().map(|b| format!("{b:02x}")).collect();
        if !reply.starts_with(format!("recorded {expected} ").as_bytes()) {
            return Ok(b"refuse host.tracker-mismatch".to_vec());
        }
    }
    Ok(reply)
}

// On success the caller must pass the owned buffer and length returned together
// by a v1 operation. No buffer ownership transfers on a transport error.
unsafe fn response(status: c_int, output: *mut u8, size: usize) -> Result<Vec<u8>, c_int> {
    if status != 0 {
        return Err(status);
    }
    // SAFETY: a successful call transfers a readable buffer of exactly size bytes.
    let bytes = unsafe { slice::from_raw_parts(output, size).to_vec() };
    unsafe { safevote_free_v1(output) };
    Ok(bytes)
}

/// Opt-in local synthesis of test ballots. Never use with real voter inputs.
#[path = "safevote_draft.rs"]
pub mod draft;
