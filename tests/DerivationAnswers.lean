import SafeVote.Format2.BallotsRow
import SafeVote.Format2.MixRow
import SafeVote.Reconcile.ChannelBinding

/-! Chapter 3.6 known answers, calculated with Python hashlib over literal
    CBOR headers. Each synthetic 32-byte field starts at its named offset.
    Group elements use pow(g, exponent, p) from examples/eg-context.json,
    serialized as 512 big-endian bytes. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def sample (offset : Nat) : Digest :=
  ⟨⟨(Array.range 32).map fun i => (offset + i).toUInt8⟩, by simp [ByteArray.size]⟩

private def expect (label : String) (actual : Bytes) (expected : String) : IO Unit := do
  unless Hash.Sha256.Hex.encode actual == expected do throw (IO.userError label)

private def registration : IO Unit := do
  let some raw := Hash.Sha256.Hex.decode?
      "582b5d3da51a7a279bc1f35fbe6d484fec952d7ce1064f8484cf66fb0f64781d"
    | throw (IO.userError "reg-commit fixture")
  if length : raw.size = 32 then
    let elector : Reconcile.Elector := ⟨"registry-007", "west", "city", true⟩
    let leaf : Roll.Leaf := ⟨sample 32, sample 64, .of "city", .of "west", .of "voter", ⟨raw,length⟩⟩
    let check := Reconcile.ChannelBinding.registrations [leaf] [elector]
    let salt := (sample 0).val
    let owners ← IO.ofExcept (check [(elector.person,salt)])
    unless owners[leaf.handle.val]? == some elector do throw (IO.userError "reg-commit opening")
    for opening in [("registry-7",salt), (elector.person,(sample 1).val)] do
      let .error "channel.registration" := check [opening]
        | throw (IO.userError "reg-commit substitution")
  else throw (IO.userError "reg-commit size")

private def mix : IO Unit := do
  let code := sample 0
  let unit := sample 32
  let a := sample 64
  let b := sample 96
  -- Array of three fields; the last is the tracker array in signed log order.
  expect "mix-input" (MixRow.firstInput code unit [a,b]).val
    "5682e0db84f845c1b3aa0aa44602e14d80c4a156a6f68c4c111b3d27403b95a0"
  expect "reordered mix-input" (MixRow.firstInput code unit [b,a]).val
    "5e53aa46e4f7893d5b7ca8ad8b8cefdbe4c9213775e46d5149b51f82dbe6c158"
  expect "empty mix-input" (MixRow.firstInput code unit []).val
    "55df196cfbaf28cd4b56f13a61ab1c736239532bbeba381d45a44866b08cfb21"
  let cell (x y : Nat) := (point (power g x), point (power g y))
  let row := #[cell 1 2, cell 3 4]
  expect "audit-id" (BallotsRow.auditId code unit row).val
    "6fce720b4ef4d71e0a4bb858090ae449b999a6bbe59c6db231747bc6eb592436"
  expect "reordered audit-id" (BallotsRow.auditId code unit row.reverse).val
    "a8dc05581ec912f087bed6a90026a020a302fdc1d579c23addb7bccc4ccddbf9"

-- The election office retains these private fields. The public affidavit
-- verifier authenticates the commitment already present in the signed row.
-- This answer exercises the specified bytes and the shared hash and encoder.
private def affidavit : IO Unit := do
  let evidence : Cbor.Value := .array [
    .text "in-person", .text "registrar", .bytes (sample 32).val, .uint 256]
  let input := "sv2/evidence-commit".toUTF8.push 0 ++
    Cbor.encode (.array [.bytes (sample 0).val, evidence])
  expect "evidence-commit" (sha input)
    "cb5094a812e6dbdcd2aa759ba5a96663a7ba8f3fdfafe5a55f38789784276d24"

def main : IO Unit := do
  registration
  affidavit
  mix
  IO.println "Registration, affidavit commitment, mix-input and audit-id answers passed."
