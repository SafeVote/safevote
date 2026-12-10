#[path = "../../clients/rust/safevote.rs"]
mod safevote;
use std::io::{self, Read, Write};

fn main() {
    let response = if let Some(fixture) = std::env::var_os("SAFEVOTE_TEST_SEAL_FIXTURE") {
        safevote::seal(&std::fs::read(fixture).unwrap())
    } else {
        let mut bytes = Vec::new();
        io::stdin().read_to_end(&mut bytes).unwrap();
        safevote::evaluate(&bytes)
    };
    io::stdout().write_all(&response.unwrap()).unwrap();
}
