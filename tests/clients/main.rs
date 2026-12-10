#[path = "../../clients/rust/safevote.rs"]
pub mod safevote;
use std::io::{self, Read, Write};

fn main() {
    let response = if let Some(dir) = std::env::var_os("SAFEVOTE_TEST_RECORDING") {
        let dir = std::path::PathBuf::from(dir);
        let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
        let pin = read("definition.bin").try_into().unwrap();
        let code = read("election.bin").try_into().unwrap();
        let evidence = read("evidence.bin");
        let result =
            safevote::verify_recorded(safevote::Mode::Test, &pin, &code, &evidence).unwrap();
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
    } else if let Some(fixture) = std::env::var_os("SAFEVOTE_TEST_SEAL_FIXTURE") {
        safevote::seal(&std::fs::read(fixture).unwrap())
    } else {
        let mut bytes = Vec::new();
        io::stdin().read_to_end(&mut bytes).unwrap();
        safevote::evaluate(&bytes)
    };
    io::stdout().write_all(&response.unwrap()).unwrap();
}
