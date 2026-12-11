import SafeVote.Format2.AdmissionReceipt

open SafeVote SafeVote.Profile SafeVote.Format2 Lean

private def b64 (s : String) : IO Bytes :=
  match Log.readBase64 s.toUTF8 with
  | some b => pure b
  | none => throw (IO.userError "bad fixture base64")

private def report (actual : Check String) (note : Bytes) (status : String) : IO Unit := do
  let some cp := (Log.readNote note).bind (fun n => Log.readCheckpoint n.text)
    | throw (IO.userError "bad checkpoint")
  let expected := Json.mkObj [("root",toJson (Hash.Sha256.Hex.encode cp.root)),
    ("size",toJson cp.size),("status",toJson status)]
  let got ← IO.ofExcept actual
  unless (← IO.ofExcept (Json.parse got)) == expected do throw (IO.userError s!"unexpected receipt {got}")

private def refuses (actual : Check String) (why : String) : Bool :=
  match actual with
  | .error e => e == why
  | .ok _ => false

def main : IO Unit := do
  let fields ← (← IO.FS.readFile "tests/fixtures/amended-audit.txt").trimAscii.toString.splitOn "\n" |>.mapM b64
  let f := fun (i : Nat) => fields[i]!
  let generated ← IO.Process.run {cmd := "node",args := #["--input-type=module","-e",
    "import {amendedFixture} from './tests/amended-fixture.ts';const f=amendedFixture();for(const x of [f.valid,f.prefixes[0],f.stale]) console.log(x.toString('base64'))"]}
  let [full,early,bad] ← generated.trimAscii.toString.splitOn "\n" |>.mapM b64
    | throw (IO.userError "missing admissions fixture")
  let code ← IO.ofExcept (DefinitionReport.digest (f 2))
  let ticket : Nat → IO (Bytes × Nat) := fun i => do
    let .ok h := BallotHeader.codec.decode ⟨16,headerLimit⟩ (f i) | throw (IO.userError "bad fixture header")
    return (sha (BallotHeader.signingInput 1 code h),h.revision.toNat)
  let (old,a) ← ticket 30
  let (new,b) ← ticket 8
  let check := fun t n record => AdmissionReceipt.check 0 (f 1) (f 2) (t ++ Profile.word n ++ record)
  report (check old a early) (f 43) "present"
  report (check new b early) (f 43) "missing"
  report (check old a full) (f 6) "present"
  report (check new b full) (f 6) "present"
  report (check new (b+1) full) (f 6) "mismatch"
  unless refuses (check old a bad) "ballot.state" && refuses (check old 0 full) "invalid-wire" &&
      refuses (AdmissionReceipt.check 2 (f 1) (f 2) (old ++ Profile.word a ++ full)) "invalid-arguments" do
    throw (IO.userError "invalid admission or request accepted")
  IO.println "Receipt presence, revision and absence follow each authenticated admissions checkpoint."
