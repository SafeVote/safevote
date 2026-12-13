// Signed synthetic fixture only. Keep inputs in memory and out of diagnostics.
#[path = "../../clients/rust/safevote.rs"]
pub mod safevote;
use safevote::draft::{self, Begin};
use std::io::{self, Read};

fn main() {
    let mut input = io::stdin().lock();
    let mut frame = || {
        let mut word = [0; 4];
        input.read_exact(&mut word).unwrap();
        let len = u32::from_be_bytes(word) as usize;
        assert!((1..=16 * 1024 * 1024).contains(&len));
        let mut data = vec![0; len];
        input.read_exact(&mut data).unwrap();
        data
    };
    let [pin, code, handle, credential, seed, choices, evidence,
         signature, review, submission, changed, presentation,
         selection, stale_selection, quiet, key, before, after] = std::array::from_fn(|_| frame());
    let [reissue_pin, reissue_code, voter, old_key, new_key, prior, later] =
        std::array::from_fn(|_| frame());
    assert!(input.read(&mut [0]).unwrap() == 0);
    let array = |data: Vec<u8>| -> [u8; 32] {
        data.try_into().unwrap_or_else(|_| panic!("wrong fixture width"))
    };
    let (pin, code, handle, seed) = (array(pin), array(code), array(handle), array(seed));
    let present = |key: &[u8], packet: &[u8]| draft::present(&pin, &code, &handle, key, packet);
    assert!(present(&credential, &evidence).unwrap() == presentation);
    assert!(present(&credential, &changed).unwrap() == b"refuse ballot.replacement");
    assert!(present(&[], &evidence).unwrap() == b"refuse row.body-digest");
    assert!(matches!(present(&vec![0; 1048577], &evidence), Err(2)));
    let quiet = array(quiet);
    let amended = draft::present(&pin, &code, &quiet, &key, &after).unwrap();
    assert!(amended.starts_with(b"{"));
    assert!(draft::refresh(&pin, &code, &quiet, &key, &before, &after).unwrap() == amended);
    assert!(draft::refresh(&pin, &code, &quiet, &key, &after, &before).unwrap() == b"refuse log.consistency");
    let refresh = |next: &[u8]| draft::refresh(&pin, &code, &handle, &credential, &evidence, next);
    assert!(refresh(&evidence).unwrap() == presentation);
    assert!(refresh(&changed).unwrap() == b"refuse ballot.replacement");
    let (reissue_pin, reissue_code, voter) = (array(reissue_pin), array(reissue_code), array(voter));
    let replacement = draft::present(&reissue_pin, &reissue_code, &voter, &new_key, &later).unwrap();
    assert!(replacement.starts_with(b"{"));
    let check = |credential: &[u8], first: &[u8], second: &[u8], replacement: &[u8]| {
        draft::check_reissue(&reissue_pin, &reissue_code, &voter, credential, first, second, replacement)
            .unwrap()
    };
    assert!(check(&old_key, &prior, &later, &new_key) == replacement);
    assert!(check(&new_key, &later, &prior, &old_key) == b"refuse log.consistency");
    assert!(check(&old_key, &prior, &later, &old_key) == b"refuse row.body-digest");
    assert!(check(&old_key, &prior, &prior, &old_key) == b"refuse ballot.credential");
    let select = |bytes: &[u8]| draft::select(&pin, &code, &handle, &credential, &seed, bytes, &evidence);
    assert!(matches!(select(&stale_selection), Ok(Begin::Refused(r)) if r == b"refuse ballot.state"));
    assert!(matches!(select(&vec![0; 163841]), Err(2)));
    let selected = || {
        let Begin::Ready(d) = select(&selection).unwrap() else { panic!("selection refused") };
        assert!(review.starts_with(b"SVP1"));
        assert!(d.tracker() == &review[4..36]);
        assert!(d.signing_input() == &review[36..]);
        d
    };
    assert!(selected().finish(&pin, &code, &evidence, &signature).unwrap() == submission);
    assert!(selected().cancel().unwrap() == b"cancelled");
    let run = |choices: &[u8]| draft::begin(&pin, &code, &handle, &credential, &seed, choices, &evidence);
    assert!(matches!(run(&[]), Ok(Begin::Refused(r)) if r.starts_with(b"refuse ")));
    assert!(matches!(run(&vec![0; 163841]), Err(2)));
    let begin = || {
        let Begin::Ready(d) = run(&choices).unwrap() else { panic!("review refused") };
        assert!(review.starts_with(b"SVP1"));
        assert!(d.tracker() == &review[4..36]);
        assert!(d.signing_input() == &review[36..]);
        d
    };
    // Move ownership across a real thread boundary. The consuming methods
    // make a second finish or cancel on the same token a compile-time error.
    let d = begin();
    let candidate = std::thread::scope(|scope| {
        scope.spawn(|| d.finish(&pin, &code, &evidence, &signature)).join().unwrap().unwrap()
    });
    assert!(candidate == submission);
    assert!(begin().cancel().unwrap() == b"cancelled");
    assert!(begin().finish(&pin, &code, &changed, &signature).unwrap() == b"refuse session.changed");
    assert!(begin().finish(&pin, &code, &evidence, &[0; 3405]).unwrap() == b"refuse ballot.signature");
    assert!(begin().finish(&pin, &code, &evidence, &[0; 4213]).unwrap() == b"refuse ballot.signature");
    assert!(matches!(begin().finish(&pin, &code, &evidence, &[0; 4214]), Err(2)));
    drop(begin());
}
