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
    fn safevote_draft_begin_v1(
        pin: *const u8, pin_len: usize, code: *const u8, code_len: usize,
        handle: *const u8, handle_len: usize, credential: *const u8, credential_len: usize,
        seed: *const u8, seed_len: usize, choices: *const u8, choices_len: usize,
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
        // SAFETY: begin transferred exactly one handle. No call outlives self.
        unsafe { safevote_draft_free_v1(self.0.as_ptr()) }
    }
}

pub enum Begin {
    Ready(Draft),
    Refused(Vec<u8>),
}

/// A review consumed by finish or cancel. Dropping it discards the session.
pub struct Draft {
    token: Token,
    review: Vec<u8>,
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

/// Supply independent pins, the credential body, private named choices and
/// pre-close SVA1 evidence. Transport errors use the existing C ABI status.
pub fn begin(
    pin: &[u8; 32], code: &[u8; 32], handle: &[u8; 32], credential: &[u8],
    seed: &[u8; 32], choices: &[u8], evidence: &[u8],
) -> Result<Begin, c_int> {
    let mut raw = ptr::null_mut();
    let mut output = ptr::null_mut();
    let mut len = 0;
    // SAFETY: the slices remain valid for the call and all output slots are distinct.
    let status = unsafe {
        safevote_draft_begin_v1(
            pin.as_ptr(), pin.len(), code.as_ptr(), code.len(),
            handle.as_ptr(), handle.len(), credential.as_ptr(), credential.len(),
            seed.as_ptr(), seed.len(), choices.as_ptr(), choices.len(),
            evidence.as_ptr(), evidence.len(), &mut raw, &mut output, &mut len,
        )
    };
    let token = NonNull::new(raw).map(Token);
    // SAFETY: the binary reply follows the same v1 copy-and-free contract.
    let review = unsafe { super::response(status, output, len)? };
    match token {
        Some(token) if review.starts_with(b"SVP1") && review.len() > 36 =>
            Ok(Begin::Ready(Draft { token, review })),
        None if review.starts_with(b"refuse ") => Ok(Begin::Refused(review)),
        _ => Err(3), // SAFEVOTE_RUNTIME: inconsistent reply and handle
    }
}

impl Draft {
    pub fn tracker(&self) -> &[u8; 32] {
        self.review[4..36].try_into().expect("validated SVP1 tracker")
    }

    /// Exact bytes for the platform to authorize after review.
    pub fn signing_input(&self) -> &[u8] {
        &self.review[36..]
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
