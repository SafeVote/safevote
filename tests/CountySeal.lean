import SafeVote.Format2.ContestProof
import SafeVote.Format2.StreamIO

/-! Test-only county fixture producer. Input consists of public context hashes.
    Output contains the canonical parts in that same order. The public seeds
    and public election key here belong only to this synthetic workload. -/
open SafeVote SafeVote.Profile SafeVote.Format2

namespace CountySeal

private def seed (i : Nat) : Nonce.Seed :=
  if i < 2 then
    ⟨⟨Array.replicate 32 (i + 1).toUInt8⟩, by simp [ByteArray.size]⟩
  else
    -- A full-width ordinal distinguishes all later rows from each other and
    -- from the two repeated-byte seeds of the retained fixture.
    ⟨scalar (i + 1), fixed_size ..⟩

private def part (ballot : Digest) (i n : Nat) : Check Bytes := do
  let written := i + 1 == n
  let marks := if written then [0,0,0,1] else [1,0,0,0]
  let shape : ContestShape := ⟨.of "city", 4, 1, 1, false, 0⟩
  let key := power g 7
  let draw := seed i
  let raw ← ContestProof.sealPart shape ContestRandomness.profileBudget ballot key draw marks
  let some r := Nonce.prepare? .int4096 ⟨draw,ballot,shape.id⟩ (.text 3 0)
    | throw "county text nonce"
  -- One two-byte open slot. The first 4 columns came from the mark sealer.
  let text := int4096.lifted key r.val (if written then 0x4100 else 0)
  let .ok (.array [id,cols,proofs,limit,.array []]) := Cbor.decode ⟨16,BallotPart.maxBytes⟩ raw
    | throw "county mark part"
  let part := Cbor.Value.array [id,cols,proofs,limit,.array [.array [ContestProof.ciphertext text]]]
  BallotPart.inspect {shape with textCiphertexts := 1} part
  return Cbor.encode part

def run (n workers : Nat) : IO Unit := do
  unless 1 ≤ n && n ≤ 48898 && 1 ≤ workers && workers ≤ 8 do
    throw (IO.userError "expected 1..48898 rows and 1..8 workers")
  let input ← IO.getStdin
  -- Validate all input before writing. At the maximum this reads 1,564,736 bytes.
  let hashes ← IO.ofExcept (← (StreamIO.readExact input (32*n) "missing context hashes").run)
  unless (← input.read 1).isEmpty do throw (IO.userError "trailing context bytes")
  let out ← IO.getStdout
  for group in [:(n + workers - 1) / workers] do
    let batch := group * workers
    let mut tasks := #[]
    for i in [batch:min (batch+workers) n] do
      let b := hashes.extract (32*i) (32*(i+1))
      if h : b.size = 32 then
        let t := Task.spawn fun _ => part ⟨b,h⟩ i n
        tasks := tasks.push t
      else throw (IO.userError "short context hash")
    for t in tasks do
      let bytes ← IO.ofExcept (← IO.wait t)
      out.write (fixed 4 bytes.size)
      out.write bytes
  out.flush

end CountySeal

def main (args : List String) : IO Unit := do
  let [rows,workers] := args | throw (IO.userError "usage: CountySeal N WORKERS")
  let some n := rows.toNat? | throw (IO.userError "invalid row count")
  let some w := workers.toNat? | throw (IO.userError "invalid worker count")
  CountySeal.run n w
