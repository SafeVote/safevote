#[path = "../../clients/rust/safevote.rs"]
mod safevote;
use std::io::{self, Read, Write};

fn main() {
    let mut bytes = Vec::new();
    io::stdin().read_to_end(&mut bytes).unwrap();
    io::stdout().write_all(&safevote::evaluate(&bytes).unwrap()).unwrap();
}
