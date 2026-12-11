//! In-memory synthetic test ballots only. Supply fresh randomness. Never log
//! private choices or seeds. No constant-time or memory erasure guarantee.
use std::ffi::{c_int, c_void};
use std::ptr::{self, NonNull};

unsafe extern "C" {
    fn safevote_draft_present_v1(
        pin: *const u8, pin_len: usize, code: *const u8, code_len: usize,
        handle: *const u8, handle_len: usize, credential: *const u8, credential_len: usize,
        evidence: *const u8, evidence_len: usize, reply: *mut *mut u8, len: *mut usize,
    ) -> c_int;
    fn safevote_draft_refresh_v1(
        pin: *const u8, pin_len: usize, code: *const u8, code_len: usize,
        handle: *const u8, handle_len: usize, credential: *const u8, credential_len: usize,
        evidence: *const u8, evidence_len: usize, next_evidence: *const u8, next_evidence_len: usize,
        reply: *mut *mut u8, len: *mut usize,
    ) -> c_int;
    fn safevote_draft_reissue_v1(
        pin: *const u8, pin_len: usize, code: *const u8, code_len: usize,
        handle: *const u8, handle_len: usize, credential: *const u8, credential_len: usize,
        evidence: *const u8, evidence_len: usize, next_evidence: *const u8, next_evidence_len: usize,
        replacement: *const u8, replacement_len: usize, reply: *mut *mut u8, len: *mut usize,
    ) -> c_int;
    fn safevote_draft_begin_v1(
        pin: *const u8, pin_len: usize, code: *const u8, code_len: usize,
        handle: *const u8, handle_len: usize, credential: *const u8, credential_len: usize,
        seed: *const u8, seed_len: usize, choices: *const u8, choices_len: usize,
        evidence: *const u8, evidence_len: usize,
        draft: *mut *mut c_void, reply: *mut *mut u8, len: *mut usize,
    ) -> c_int;
    fn safevote_draft_select_v1(
        pin: *const u8, pin_len: usize, code: *const u8, code_len: usize,
        handle: *const u8, handle_len: usize, credential: *const u8, credential_len: usize,
        seed: *const u8, seed_len: usize, selection: *const u8, selection_len: usize,
        evidence: *const u8, evidence_len: usize,
        draft: *mut *mut c_void, reply: *mut *mut u8, len: *mut usize,
    ) -> c_int;
    fn safevote_draft_finish_v1(
        draft: *mut c_void, pin: *const u8, pin_len: usize, code: *const u8, code_len: usize,
        evidence: *const u8, evidence_len: usize, signature: *const u8, signature_len: usize,
        reply: *mut *mut u8, len: *mut usize,
    ) -> c_int;
    fn safevote_draft_cancel_v1(
        draft: *mut c_void, reply: *mut *mut u8, len: *mut usize,
    ) -> c_int;
    fn safevote_draft_free_v1(draft: *mut c_void);
}

struct Token(NonNull<c_void>);

// SAFETY: the native handle supports transfer to another thread. Ownership
// is exclusive. A token cannot be cloned, and neither operation borrows it.
unsafe impl Send for Token {}

impl Drop for Token {
    fn drop(&mut self) {
        // SAFETY: begin or select transferred exactly one handle. No call outlives self.
        unsafe { safevote_draft_free_v1(self.0.as_ptr()) }
    }
}

// Borrow the SVP1 bytes directly from the owned native reply. The caller
// keeps ownership of all input slices, including the seed and selections.
struct Review(NonNull<[u8]>);

// SAFETY: the reply is an independent allocation with exclusive ownership.
// It may be read and released on the thread to which the draft moves.
unsafe impl Send for Review {}

impl Review {
    fn bytes(&self) -> &[u8] {
        // SAFETY: the v1 response stays allocated until this object's Drop.
        unsafe { self.0.as_ref() }
    }
}

impl Drop for Review {
    fn drop(&mut self) {
        // SAFETY: the original v1 response pointer is released exactly once.
        unsafe { super::safevote_free_v1(self.0.as_ptr().cast()) }
    }
}

pub enum Begin {
    Ready(Draft),
    Refused(Vec<u8>),
}

/// A review consumed by finish or cancel. Dropping it discards the session.
pub struct Draft {
    token: Token,
    review: Review,
}

/// Verify the available test ballot without creating a session. Returns
/// UTF-8 JSON or raw refusal bytes. Begin rechecks the supplied evidence.
pub fn present(
    pin: &[u8; 32], code: &[u8; 32], handle: &[u8; 32], credential: &[u8], evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    let mut output = ptr::null_mut();
    let mut len = 0;
    // SAFETY: all borrowed slices outlive the call and the output slots are distinct.
    let status = unsafe {
        safevote_draft_present_v1(
            pin.as_ptr(), pin.len(), code.as_ptr(), code.len(),
            handle.as_ptr(), handle.len(), credential.as_ptr(), credential.len(),
            evidence.as_ptr(), evidence.len(), &mut output, &mut len,
        )
    };
    // SAFETY: the native call follows the v1 copy-and-free contract.
    unsafe { super::response(status, output, len) }
}

/// Check both histories and return the later ballot JSON or raw refusal bytes.
/// Discard earlier choices if the presentation changes. An extension alone
/// does not establish that this is the latest available record.
pub fn refresh(
    pin: &[u8; 32], code: &[u8; 32], handle: &[u8; 32], credential: &[u8],
    evidence: &[u8], next_evidence: &[u8],
) -> Result<Vec<u8>, c_int> {
    let mut output = ptr::null_mut();
    let mut len = 0;
    // SAFETY: all borrowed slices outlive the call and the output slots are distinct.
    let status = unsafe {
        safevote_draft_refresh_v1(
            pin.as_ptr(), pin.len(), code.as_ptr(), code.len(),
            handle.as_ptr(), handle.len(), credential.as_ptr(), credential.len(),
            evidence.as_ptr(), evidence.len(), next_evidence.as_ptr(), next_evidence.len(),
            &mut output, &mut len,
        )
    };
    // SAFETY: the native call follows the v1 copy-and-free contract.
    unsafe { super::response(status, output, len) }
}

/// Verify a changed credential in a strictly longer witnessed history.
/// Return the replacement ballot JSON or raw refusal bytes. Discard the
/// previous review and ask for fresh choices before preparing a new one.
pub fn check_reissue(
    pin: &[u8; 32], code: &[u8; 32], handle: &[u8; 32], credential: &[u8],
    evidence: &[u8], next_evidence: &[u8], replacement: &[u8],
) -> Result<Vec<u8>, c_int> {
    let mut output = ptr::null_mut();
    let mut len = 0;
    // SAFETY: all borrowed slices outlive the call and the output slots are distinct.
    let status = unsafe {
        safevote_draft_reissue_v1(
            pin.as_ptr(), pin.len(), code.as_ptr(), code.len(),
            handle.as_ptr(), handle.len(), credential.as_ptr(), credential.len(),
            evidence.as_ptr(), evidence.len(), next_evidence.as_ptr(), next_evidence.len(),
            replacement.as_ptr(), replacement.len(), &mut output, &mut len,
        )
    };
    // SAFETY: the native call follows the v1 copy-and-free contract.
    unsafe { super::response(status, output, len) }
}

/// Supply independent pins, the credential body, private named choices and
/// pre-close SVA1 evidence. Transport errors use the existing C ABI status.
pub fn begin(
    pin: &[u8; 32], code: &[u8; 32], handle: &[u8; 32], credential: &[u8],
    seed: &[u8; 32], choices: &[u8], evidence: &[u8],
) -> Result<Begin, c_int> {
    start(pin, code, handle, credential, seed, Packet::Choices(choices), evidence)
}

/// Open the same single-use review with a compact UTF-8 sv2/select/1 envelope.
/// Lean checks the presentation digest and maps display order to ballot order.
pub fn select(
    pin: &[u8; 32], code: &[u8; 32], handle: &[u8; 32], credential: &[u8],
    seed: &[u8; 32], selection: &[u8], evidence: &[u8],
) -> Result<Begin, c_int> {
    start(pin, code, handle, credential, seed, Packet::Selection(selection), evidence)
}

enum Packet<'a> {
    Choices(&'a [u8]),
    Selection(&'a [u8]),
}

fn start(
    pin: &[u8; 32], code: &[u8; 32], handle: &[u8; 32], credential: &[u8],
    seed: &[u8; 32], packet: Packet<'_>, evidence: &[u8],
) -> Result<Begin, c_int> {
    let open = match packet {
        Packet::Choices(_) => safevote_draft_begin_v1,
        Packet::Selection(_) => safevote_draft_select_v1,
    };
    let (Packet::Choices(bytes) | Packet::Selection(bytes)) = packet;
    let mut raw = ptr::null_mut();
    let mut output = ptr::null_mut();
    let mut len = 0;
    // SAFETY: the slices remain valid for the call and all output slots are distinct.
    let status = unsafe {
        open(
            pin.as_ptr(), pin.len(), code.as_ptr(), code.len(),
            handle.as_ptr(), handle.len(), credential.as_ptr(), credential.len(),
            seed.as_ptr(), seed.len(), bytes.as_ptr(), bytes.len(),
            evidence.as_ptr(), evidence.len(), &mut raw, &mut output, &mut len,
        )
    };
    let token = NonNull::new(raw).map(Token);
    if status != 0 {
        return Err(status);
    }
    // A successful v1 call transfers the entire reply, including on refusal.
    let review = Review(NonNull::slice_from_raw_parts(NonNull::new(output).ok_or(3)?, len));
    let bytes = review.bytes();
    match token {
        Some(token) if bytes.starts_with(b"SVP1") && bytes.len() > 36 =>
            Ok(Begin::Ready(Draft { token, review })),
        None if bytes.starts_with(b"refuse ") => Ok(Begin::Refused(bytes.to_vec())),
        _ => Err(3), // SAFEVOTE_RUNTIME: inconsistent reply and handle
    }
}

impl Draft {
    pub fn tracker(&self) -> &[u8; 32] {
        self.review.bytes()[4..36].try_into().expect("validated SVP1 tracker")
    }

    /// Exact bytes for the platform to authorize after review.
    pub fn signing_input(&self) -> &[u8] {
        &self.review.bytes()[36..]
    }

    /// Recheck the current prefix and signature. Returns an SVB1 candidate
    /// or raw refusal bytes. A candidate is not an admission receipt.
    pub fn finish(
        self, pin: &[u8; 32], code: &[u8; 32], evidence: &[u8], signature: &[u8],
    ) -> Result<Vec<u8>, c_int> {
        let mut output = ptr::null_mut();
        let mut len = 0;
        // SAFETY: self owns a valid handle and keeps it alive through return.
        // Inputs are borrowed and output slots are distinct.
        let status = unsafe {
            safevote_draft_finish_v1(
                self.token.0.as_ptr(), pin.as_ptr(), pin.len(), code.as_ptr(), code.len(),
                evidence.as_ptr(), evidence.len(), signature.as_ptr(), signature.len(),
                &mut output, &mut len,
            )
        };
        // SAFETY: ownership of the reply transfers on status zero.
        unsafe { super::response(status, output, len) }
    }

    pub fn cancel(self) -> Result<Vec<u8>, c_int> {
        let mut output = ptr::null_mut();
        let mut len = 0;
        // SAFETY: self owns the handle and both output slots are writable.
        let status = unsafe { safevote_draft_cancel_v1(self.token.0.as_ptr(), &mut output, &mut len) };
        // SAFETY: ownership of the reply transfers on status zero.
        unsafe { super::response(status, output, len) }
    }
}
