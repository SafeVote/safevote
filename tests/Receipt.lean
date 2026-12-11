import SafeVote.Format2.Receipt

/-! Exercise the ordinary receipt surface against independently framed, signed
    elections, including an accepted replacement and a later zero-count close. -/
open SafeVote SafeVote.Profile SafeVote.Format2 Lean

private def unwrap {α} : Check α → IO α := IO.ofExcept
private def b64 (s : String) : IO Bytes :=
  match Log.readBase64 s.toUTF8 with
  | some b => pure b
  | none => throw (IO.userError "bad fixture base64")

private def compare (actual : String) (note : Bytes) (status : String) : IO Unit := do
  let some cp := (Log.readNote note).bind (fun n => Log.readCheckpoint n.text)
    | throw (IO.userError "bad fixture checkpoint")
  let expected := Json.mkObj [("root",toJson (Hash.Sha256.Hex.encode cp.root)),
    ("size",toJson cp.size),("status",toJson status),("unchecked",Json.arr #[])]
  unless (← unwrap (Json.parse actual)) == expected do
    throw (IO.userError s!"expected {expected.compress}, got {actual}")

def main : IO Unit := do
  let fields ← (← IO.FS.readFile "tests/fixtures/tally.txt").trimAscii.toString.splitOn "\n" |>.mapM b64
  let f := fun (i : Nat) => fields[i]!
  let generated ← IO.Process.run {cmd := "node",args := #["--input-type=module","-e",
    "import {tallyFixture} from './tests/tally-fixture.ts';const f=tallyFixture();for(const x of [f.valid,f.empty,f.wrongTotal]) console.log(x.toString('base64'))"]}
  let [record,empty,bad] ← generated.trimAscii.toString.splitOn "\n" |>.mapM b64
    | throw (IO.userError "missing records")
  let code ← unwrap (DefinitionReport.digest (f 2))
  let tracker : Nat → IO Bytes := fun i => do
    let .ok header := BallotHeader.codec.decode ⟨16,headerLimit⟩ (f i)
      | throw (IO.userError "invalid fixture header")
    pure (sha (BallotHeader.signingInput 1 code header))
  let first ← tracker 28
  let east ← tracker 35
  let west ← tracker 8
  let query := fun (key : Bytes) (n : Nat) (evidence : Bytes) =>
    Receipt.reply 0 (f 1 ++ f 2 ++ key ++ Profile.word n ++ evidence)
  for (t,n,outcome) in [(first,1,"excluded"),(east,1,"counted"),(west,2,"counted"),
      (zeros 32,1,"missing"),(west,1,"mismatch")] do
    compare (query t n record) (f 102) outcome
  compare (query west 2 empty) (f 140) "excluded"
  unless query west 2 bad == "refuse tally.combine" &&
      query east 0 record == "refuse invalid-wire" && query east 257 record == "refuse invalid-wire" &&
      Receipt.reply 1 (f 1 ++ f 2 ++ east ++ Profile.word 1 ++ record) == "refuse invalid-arguments" &&
      Receipt.reply 0 (zeros 63) == "refuse invalid-wire" do
    throw (IO.userError "framing, mode, revision or invalid tally accepted")
  let key ← unwrap (DefinitionReport.digest east)
  let row : Disposition.Row := ⟨1,east,1,true⟩
  unless Receipt.status [row,{row with revision := 2}] key 1 == "mismatch" do
    throw (IO.userError "ambiguous tracker accepted")
  IO.println "Verified one ordinary receipt against the signed checkpoint, including replacement, exclusion and invalid records."
