#[path = "../../clients/rust/safevote.rs"]
pub mod safevote;
use std::io::{self, Read, Write};

fn main() {
    let response = if let Some(dir) = std::env::var_os("SAFEVOTE_TEST_RECORDING") {
        let dir = std::path::PathBuf::from(dir);
        let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
        safevote::verify_recorded(
            safevote::Mode::Test,
            &read("definition.bin").try_into().unwrap(),
            &read("election.bin").try_into().unwrap(),
            &read("evidence.bin"),
        )
    } else if let Some(fixture) = std::env::var_os("SAFEVOTE_TEST_SEAL_FIXTURE") {
        safevote::seal(&std::fs::read(fixture).unwrap())
    } else {
        let mut bytes = Vec::new();
        io::stdin().read_to_end(&mut bytes).unwrap();
        safevote::evaluate(&bytes)
    };
    io::stdout().write_all(&response.unwrap()).unwrap();
}
