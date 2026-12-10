//! No Cargo dependencies. Link the host library with -L native=build.
use std::os::raw::c_int;
use std::{ptr, slice};

#[link(name = "safevote")]
unsafe extern "C" {
    fn safevote_eval_v1(input: *const u8, len: usize,
                        output: *mut *mut u8, size: *mut usize) -> c_int;
    fn safevote_seal_v1(input: *const u8, len: usize,
                        output: *mut *mut u8, size: *mut usize) -> c_int;
    fn safevote_free_v1(output: *mut u8);
}

/// Transport failures are Err. Domain errors are JSON responses with ok=false.
pub fn evaluate(request: &[u8]) -> Result<Vec<u8>, c_int> {
    call(request, safevote_eval_v1)
}

/// Local synthetic drafts only. Never log or transmit the private packet.
pub fn seal(request: &[u8]) -> Result<Vec<u8>, c_int> {
    call(request, safevote_seal_v1)
}

type Operation = unsafe extern "C" fn(*const u8, usize, *mut *mut u8, *mut usize) -> c_int;

fn call(request: &[u8], operation: Operation) -> Result<Vec<u8>, c_int> {
    let mut output = ptr::null_mut();
    let mut size = 0;
    // SAFETY: the input slice outlives the call. Both output slots are writable.
    let status = unsafe { operation(request.as_ptr(), request.len(), &mut output, &mut size) };
    if status != 0 {
        return Err(status);
    }
    // SAFETY: a successful call transfers a readable buffer of exactly size bytes.
    let bytes = unsafe { slice::from_raw_parts(output, size).to_vec() };
    unsafe { safevote_free_v1(output) };
    Ok(bytes)
}
