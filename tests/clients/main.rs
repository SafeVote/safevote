#[path = "../../clients/rust/safevote.rs"]
pub mod safevote;
use std::io::{self, Write};

fn main() {
    if let Some(path) = std::env::var_os("SAFEVOTE_TEST_LOG_ENTRY") {
        let entry = std::fs::read(path).unwrap();
        if entry.is_empty() {
            assert_eq!(safevote::decode_log_entry(&vec![0; 65536]), Err(2));
        }
        io::stdout().write_all(&safevote::decode_log_entry(&entry).unwrap()).unwrap();
        return;
    }
    let definition = std::env::var_os("SAFEVOTE_TEST_DEFINITION");
    let amended = std::env::var_os("SAFEVOTE_TEST_AMENDED_BALLOT");
    let opening = std::env::var_os("SAFEVOTE_TEST_OPENING");
    let recency = std::env::var_os("SAFEVOTE_TEST_OBSERVER_RECENCY");
    let observer = recency.clone().or_else(|| std::env::var_os("SAFEVOTE_TEST_OBSERVER"));
    let admissions = std::env::var_os("SAFEVOTE_TEST_ADMISSIONS");
    let pending_pair = std::env::var_os("SAFEVOTE_TEST_PENDING_PAIR");
    let pending = pending_pair.clone().or_else(|| std::env::var_os("SAFEVOTE_TEST_PENDING"));
    let canvass = std::env::var_os("SAFEVOTE_TEST_AMENDED_CANVASS");
    let amended_tally = std::env::var_os("SAFEVOTE_TEST_AMENDED_TALLY");
    let amended_receipt = std::env::var_os("SAFEVOTE_TEST_AMENDED_RECEIPT");
    let open_receipt = std::env::var_os("SAFEVOTE_TEST_OPEN_RECEIPT");
    let receipt_lookup = open_receipt.clone().or_else(|| std::env::var_os("SAFEVOTE_TEST_RECEIPT_LOOKUP"));
    let receipt = amended_receipt.is_some() || receipt_lookup.is_some();
    let disposition = std::env::var_os("SAFEVOTE_TEST_DISPOSITION");
    let tally = std::env::var_os("SAFEVOTE_TEST_TALLY");
    let open_tally = std::env::var_os("SAFEVOTE_TEST_OPEN_TALLY");
    let pair = std::env::var_os("SAFEVOTE_TEST_AMENDED_AGREEMENT");
    let response = if let Some(dir) = std::env::var_os("SAFEVOTE_TEST_REVIEW") {
        let dir = std::path::PathBuf::from(dir);
        let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
        let pin = read("definition.bin").try_into().unwrap();
        let code = read("election.bin").try_into().unwrap();
        safevote::verify_review(
            safevote::Mode::Test, &pin, &code,
            &read("policy.bin"), &read("left.bin"), &read("right.bin"),
        )
    } else if let Some(dir) = pair.as_ref().cloned().or_else(|| std::env::var_os("SAFEVOTE_TEST_AGREEMENT")) {
        let verify = match (pair.is_some(), std::env::var_os("SAFEVOTE_TEST_TIMES").is_some()) {
            (true, true) => safevote::verify_amended_agreement_report,
            (false, true) => safevote::verify_agreement_report,
            (true, false) => safevote::verify_amended_agreement,
            (false, false) => safevote::verify_agreement,
        };
        let dir = std::path::PathBuf::from(dir);
        let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
        let pin = read("definition.bin").try_into().unwrap();
        let code = read("election.bin").try_into().unwrap();
        let left = read("left.bin");
        let right = read("right.bin");
        let compare = |a: &[u8], b: &[u8]| {
            verify(safevote::Mode::Test, &pin, &code, a, b)
        };
        let result = compare(&left, &right).unwrap();
        if result.starts_with(b"agreed ") {
            for (bad, status) in [(vec![], 1), (vec![0; 16 * 1024 * 1024 + 1], 2)] {
                assert_eq!(compare(&bad, &right), Err(status));
                assert_eq!(compare(&left, &bad), Err(status));
            }
        }
        Ok(result)
    } else if let Some(dir) = definition.as_ref().or(amended.as_ref())
        .or(opening.as_ref()).or(observer.as_ref()).or(admissions.as_ref()).or(pending.as_ref())
        .or(canvass.as_ref()).or(amended_tally.as_ref()).or(amended_receipt.as_ref()).or(disposition.as_ref())
        .or(receipt_lookup.as_ref()).or(open_tally.as_ref()).or(tally.as_ref()) {
        let operation = if definition.is_some() {
            safevote::verify_definition
        } else if amended.is_some() {
            safevote::verify_amended_ballot
        } else if opening.is_some() {
            safevote::verify_opening
        } else if recency.is_some() {
            safevote::assess_observer_history
        } else if observer.is_some() {
            safevote::verify_observer_history
        } else if admissions.is_some() {
            safevote::verify_admissions
        } else if pending_pair.is_some() {
            safevote::check_pending_pair
        } else if pending.is_some() {
            safevote::check_pending
        } else if canvass.is_some() {
            safevote::verify_amended_canvass
        } else if amended_tally.is_some() {
            safevote::verify_amended_tally
        } else if amended_receipt.is_some() {
            safevote::verify_amended_receipt
        } else if open_receipt.is_some() {
            safevote::verify_open_receipt
        } else if receipt_lookup.is_some() {
            safevote::verify_receipt_lookup
        } else if disposition.is_some() {
            safevote::verify_disposition
        } else if open_tally.is_some() {
            safevote::verify_open_tally
        } else {
            safevote::verify_tally
        };
        let dir = std::path::PathBuf::from(dir);
        let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
        let pin = read("definition.bin").try_into().unwrap();
        let code = read("election.bin").try_into().unwrap();
        let evidence = read("evidence.bin");
        let verify = |mode, packet: &[u8]| operation(mode, &pin, &code, packet);
        let result = verify(safevote::Mode::Test, &evidence).unwrap();
        if !result.starts_with(b"refuse ") &&
            (receipt_lookup.is_none() || std::env::var("SAFEVOTE_TEST_RECEIPT_LIMITS").as_deref() == Ok("1")) &&
            (open_tally.is_none() || std::env::var("SAFEVOTE_TEST_OPEN_LIMITS").as_deref() == Ok("1")) &&
            ((pending.is_none() && amended_receipt.is_none()) || std::env::var("SAFEVOTE_TEST_PENDING_LIMITS").as_deref() == Ok("1")) {
            let live = verify(safevote::Mode::Live, &evidence).unwrap();
            if receipt || disposition.is_some() || pending.is_some() || observer.is_some() || open_tally.is_some() {
                assert_eq!(live, b"refuse invalid-arguments");
            } else {
                assert_eq!(live, b"refuse definition.invalid");
            }
            let packet_limit = 16 * 1024 * 1024;
            let limit = if open_receipt.is_some() {
                36 + 82 * 1024 * 1024
            } else if open_tally.is_some() {
                safevote::SAFEVOTE_MAX_OPEN_TALLY_BYTES_V1
            } else if receipt {
                packet_limit + 36
            } else if observer.is_some() {
                32 + 8 + 8192 + packet_limit + if recency.is_some() { 24 } else { 0 }
            } else if pending_pair.is_some() {
                76 + 3 * packet_limit
            } else if pending.is_some() {
                72 + 2 * packet_limit
            } else {
                packet_limit
            };
            let oversized = vec![0; limit + 1];
            if open_tally.is_some() {
                let beyond_svt1 = &oversized[..packet_limit + 1];
                assert_eq!(verify(safevote::Mode::Test, beyond_svt1).unwrap(), b"refuse invalid-wire");
                assert_eq!(safevote::verify_tally(safevote::Mode::Test, &pin, &code, beyond_svt1), Err(2));
            }
            if receipt || pending.is_some() || observer.is_some() {
                assert_eq!(verify(safevote::Mode::Test, &oversized[..limit]).unwrap(), b"refuse invalid-wire");
            }
            assert_eq!(verify(safevote::Mode::Test, &oversized), Err(2));
        }
        Ok(result)
    } else if let Some(dir) = std::env::var_os("SAFEVOTE_TEST_EXTENSION") {
        let dir = std::path::PathBuf::from(dir);
        let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
        let pin = read("definition.bin").try_into().unwrap();
        let code = read("election.bin").try_into().unwrap();
        let earlier = read("earlier.bin");
        let later = read("later.bin");
        let compare = |a: &[u8], b: &[u8]| {
            safevote::verify_extension(safevote::Mode::Test, &pin, &code, a, b)
        };
        let result = compare(&earlier, &later).unwrap();
        if result.starts_with(b"consistent ") {
            for (bad, status) in [(vec![], 1), (vec![0; 4 * 1024 * 1024 + 1], 2)] {
                assert_eq!(compare(&bad, &later), Err(status));
                assert_eq!(compare(&earlier, &bad), Err(status));
            }
        }
        Ok(result)
    } else if let Some(dir) = std::env::var_os("SAFEVOTE_TEST_RECORDING") {
        let dir = std::path::PathBuf::from(dir);
        let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
        let pin = read("definition.bin").try_into().unwrap();
        let code = read("election.bin").try_into().unwrap();
        let evidence = read("evidence.bin");
        let result =
            safevote::verify_recorded(safevote::Mode::Test, &pin, &code, &evidence).unwrap();
        let saved: [u8; 32] = read("tracker.bin").try_into().unwrap();
        let verify = |tracker| {
            safevote::verify_my_recording(safevote::Mode::Test, &pin, &code, &evidence, tracker)
                .unwrap()
        };
        // The API only accepts &[u8; 32]. Reject other sizes at the byte-slice boundary.
        for bad in [vec![0u8; 31], vec![0u8; 33]] {
            assert!(<&[u8; 32]>::try_from(bad.as_slice()).is_err());
        }
        assert_eq!(verify(&saved), result);
        let mut wrong = saved;
        wrong[31] ^= 1;
        let expected: &[u8] = if result.starts_with(b"recorded ") {
            b"refuse host.tracker-mismatch"
        } else {
            &result
        };
        assert_eq!(verify(&wrong), expected);
        if result.starts_with(b"recorded ") {
            let live = safevote::verify_recorded(safevote::Mode::Live, &pin, &code, &evidence);
            assert_eq!(live.unwrap(), b"refuse definition.invalid");
            let oversized = vec![0; 4 * 1024 * 1024 + 1];
            assert_eq!(
                safevote::verify_recorded(safevote::Mode::Test, &pin, &code, &oversized),
                Err(2)
            );
        }
        Ok(result)
    } else {
        eprintln!("Expected a Format 2 fixture selector.");
        std::process::exit(2);
    };
    io::stdout().write_all(&response.unwrap()).unwrap();
}
