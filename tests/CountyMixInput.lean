import SafeVote.Format2.CountyMixInput
import SafeVote.Format2.TallyWire
import SafeVote.Format2.MixRow

/-! Signed replay against the ordinary matrix, plus an isolated ordering test
    at the county ceiling. The ordering test uses synthetic row identifiers. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def digest (hex : String) : IO Digest := do
  let some b := Hash.Sha256.Hex.decode? hex | throw (IO.userError "invalid pinned digest")
  if size : b.size = 32 then return ⟨b,size⟩ else throw (IO.userError "wrong pin width")

private def history (name : String) : IO Bytes := do
  let packet ← IO.FS.readBinFile s!"tests/fixtures/wire-open-counts/{name}.svu"
  unless packet.extract 0 4 == "SVU1".toUTF8 do throw (IO.userError "wrong archive")
  return packet.extract 20 (20 + num (packet.extract 16 20))

private def expectError (code : String) (result : Check α) : IO Unit := do
  match result with
  | .error why => unless why == code do throw (IO.userError s!"{why}, expected {code}")
  | .ok _ => throw (IO.userError s!"expected {code}")

private def signedExample : IO Unit := do
  let pin ← digest "02b227a5ce6e8dca75fc544e37f2b6b8638f2f5b9efe01c9e52b8d4c71e90bb0"
  let code ← digest "d36f29134538a021e3c1648348ccf7bf34b244934fdbcd3a4f31d47ddf7da8b6"
  let raw ← history "write-in"
  let small ← IO.ofExcept (TallyWire.readClosed Definition.openPreviewCaps pin code raw)
  -- This retained election includes a credential replacement; the county wire excludes it.
  expectError "limits.exceeded" (TallyWire.readClosedCounty Definition.openPreviewCaps pin code raw)
  let [old] ← IO.ofExcept (MixInput.derive small.verified) | throw (IO.userError "expected one ordinary unit")
  let result ← IO.ofExcept (CountyMixInput.derive small.verified)
  unless result.id == old.id && result.trackers == old.trackers && result.initial == old.initial &&
      result.trackers.length == 2 && result.initial.all (fun r => r.length == 4) do
    throw (IO.userError "county rows or trackers differ from the signed replacement election")
  let st0 := MixRow.firstInput code old.id old.trackers
  unless MixRow.firstInput code result.id result.trackers == st0 do
    throw (IO.userError "stage-zero transcript changed")
  -- A second signed close has no replacements and multiple contests.
  let pin ← digest "e664c34e50e6a88e513648fc66c6fd8917883bfd099a4d0586f81b4a4d4ce2c1"
  let code ← digest "8656ac8a6dad2d07b7bdd72521fa20e0926a71973c5a2550af071a1a34813623"
  let raw ← history "mixed-units"
  let small ← IO.ofExcept (TallyWire.readClosed Definition.openPreviewCaps pin code raw)
  let large ← IO.ofExcept (TallyWire.readClosedCounty Definition.openPreviewCaps pin code raw)
  unless small.verified.counted == large.verified.counted do throw (IO.userError "different selections")
  expectError "class.unsupported" (CountyMixInput.derive small.verified)
  expectError "class.unsupported" (CountyMixInput.derive large.verified)

/-- Exercise both county layers together with the exact five-column shape
    and one cast per voter, on a small independently signed history. -/
private def countyExample : IO Unit := do
  let data ← IO.Process.run {cmd := "node", args := #["tests/generate-views.ts","--county-history","2"]}
  let fields ← (data.trimAscii.toString.splitOn "\n").mapM fun line => do
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid county fixture")
    pure raw
  let [p,c,raw] := fields | throw (IO.userError "expected two pins and a closed county history")
  let pin ← digest (Hash.Sha256.Hex.encode p)
  let code ← digest (Hash.Sha256.Hex.encode c)
  let ordinary ← IO.ofExcept (TallyWire.readClosed Definition.openPreviewCaps pin code raw)
  let county ← IO.ofExcept (TallyWire.readClosedCounty Definition.openPreviewCaps pin code raw)
  let [expected] ← IO.ofExcept (MixInput.derive ordinary.verified)
    | throw (IO.userError "expected a single mix unit")
  let actual ← IO.ofExcept (CountyMixInput.derive county.verified)
  unless county.base.snapshot.rows.length == 11 && county.base.snapshot.roll.length == 2 &&
      county.verified.counted == ordinary.verified.counted && actual.trackers.length == 2 &&
      actual.initial.length == 2 && actual.initial.all (fun row => row.length == 5) &&
      actual.initial == expected.initial && actual.trackers == expected.trackers &&
      actual.id == expected.id && MixRow.firstInput code actual.id actual.trackers ==
        MixRow.firstInput code expected.id expected.trackers do
    throw (IO.userError "county close, five-column matrix or stage-zero commitment changed")

private def scale : IO Unit := do
  let n := CountyMixInput.maxRows
  IO.ofExcept (CountyMixInput.capacity n 5)
  expectError "limits.exceeded" (CountyMixInput.capacity (n+1) 5)
  expectError "limits.exceeded" (CountyMixInput.capacity n 6)
  expectError "tally.input" (CountyMixInput.capacity 0 5)
  let ward : Cbor.Token := ⟨"ward",by decide⟩
  let parts := (List.range n).reverse.map fun i =>
    SumInput.Contribution.mk ⟨word (2*i),fixed 32 (i+17),i⟩ ⟨ward,ward⟩ (word (3*i))
  let ordered := CountyMixInput.sorted parts
  for x in ordered, i in [:n] do
    unless x.val.ballot.position == i && x.val.ballot.tracker == fixed 32 (i+17) &&
        x.val.part == word (3*i) do throw (IO.userError "signed row association changed")
  unless ordered.length == n do throw (IO.userError "lost source rows")

def main : IO Unit := do
  signedExample
  countyExample
  scale
  IO.println "County mix input: signed matrix and stage-zero digest agree; 48,898 reversed rows retain their trackers and parts."
