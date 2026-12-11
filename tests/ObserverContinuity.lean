import SafeVote.Format2.ObserverContinuity

open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.ObserverContinuity

private def repeated (c : Char) (n : Nat) := String.ofList (List.replicate n c)
private def pin : Bytes := ⟨Array.replicate 32 0x11⟩
private def code : Bytes := ⟨Array.replicate 32 0x22⟩
private def key := "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy"
private def fp := repeated 'a' 64
private def fp2 := repeated 'b' 64
private def office := "b989888ed145c2735d3b8714c1f6e4dca17ed02a71ebeb8c05bb78107d1391f0"
private def first : Approval := ⟨fp,"one@example.test","west",key,1,""⟩
private def second : Approval := {first with revision := 2, previous := fp, fingerprint := fp2}
private def frame (bytes : Bytes) := word bytes.size ++ bytes
private def fields (a : Approval) := join ([a.fingerprint,a.identity,a.source,a.officeKey,
  toString a.revision,a.previous].map (fun x => frame x.toUTF8))
private def header (op : UInt8) := "SVOC".toUTF8.push op
private def prior : Option Bytes → Bytes
  | none => ⟨#[0]⟩
  | some bytes => (⟨#[1]⟩ : Bytes) ++ frame bytes
private def run (b : Bytes) := reply 0 (pin ++ code ++ b)
private def demand (test : String) (got expected : String) : IO Unit :=
  unless got == expected do throw (IO.userError s!"{test}: got {got}, wanted {expected}")
private def verdict (s : String) := "{\"check\":\"" ++ s ++ "\"}"
private def remembered (rev : Nat) (f k : String) := "[" ++ toString rev ++ ",\"" ++ f ++ "\",\"" ++ k ++ "\"]"

private def savedCase (a : Approval) (saved : Option String) (wanted : String) : IO Unit :=
  demand ("remembered " ++ wanted) (run (header 1 ++ fields a ++ prior (saved.map String.toUTF8))) (verdict wanted)

private def rotate (a : Approval) (old : Option Approval) (wanted : String) : IO Unit := do
  let previous : Bytes := match old with
    | none => ⟨#[0]⟩
    | some x => (⟨#[1]⟩ : Bytes) ++ fields x
  demand ("rotation " ++ wanted) (run (header 2 ++ fields a ++ previous)) (verdict wanted)

private def envelope :=
  "{\"bytes\":4,\"collectedAt\":\"2026-04-03T08:09:10Z\",\"definition\":\"d\",\"election\":\"e\",\"format\":\"safevote-observer-history-v1\",\"identity\":\"one@example.test\",\"mode\":\"test\",\"root\":\"r\",\"sha256\":\"h\",\"signature\":\"sample\",\"size\":1,\"source\":\"west\"}\n"

private def labelCase (who whereFrom env expected : String) : IO Unit :=
  demand "attestation labels" (run (header 3 ++ frame who.toUTF8 ++ frame whereFrom.toUTF8 ++ frame env.toUTF8)) expected

def main : IO Unit := do
  let bytes := remembered 1 fp office
  -- Independent Python hashlib and json.dumps goldens for the existing device index and tuple.
  let index := "c68c4b129dd3e18ba23aa6375945fea48632fd837557bfa1258087e7b6d4b1eb"
  let saved := "[1,\\\"" ++ fp ++ "\\\",\\\"" ++ office ++ "\\\"]"
  demand "persistent index and exact tuple" (run (header 0 ++ fields first))
    ("{\"check\":\"prepared\",\"index\":\"" ++ index ++ "\",\"saved\":\"" ++ saved ++ "\"}")
  savedCase second none "first"
  savedCase first (some bytes) "same"
  savedCase second (some bytes) "next"
  savedCase first (some (remembered 2 fp2 fp2)) "older"
  savedCase first (some (remembered 1 fp2 office)) "conflict"
  savedCase second (some (remembered 1 fp fp2)) "conflict"
  savedCase {second with revision := 3} (some bytes) "gap"
  savedCase {second with previous := fp2} (some bytes) "conflict"
  for bad in ["",bytes ++ " ",bytes.replace "[1," "[01,",bytes.replace fp (repeated 'A' 64),
      remembered 0 fp office,remembered 9007199254740992 fp office,repeated 'x' 161] do
    savedCase second (some bad) "storage"
  rotate second none "first"
  rotate first (some first) "same"
  rotate second (some first) "next"
  for a in [{second with revision := 3},{second with previous := fp2},
      {second with identity := "other"},{second with source := "east"},
      {second with officeKey := key.replace "Iy" "Iz"}] do rotate a (some first) "conflict"
  labelCase first.identity first.source envelope (verdict "match")
  labelCase "other" first.source envelope (verdict "conflict")
  labelCase first.identity "east" envelope (verdict "conflict")
  labelCase first.identity first.source (envelope.replace "identity" "identical") "refuse observer.attestation"
  labelCase first.identity first.source (envelope ++ " ") "refuse observer.attestation"
  labelCase first.identity first.source "{}" "refuse observer.attestation"
  demand "extra field" (run ((header 1 ++ fields first ++ prior none).push 0)) "refuse invalid-wire"
  demand "bad option" (run ((header 1 ++ fields first).push 2)) "refuse invalid-wire"
  demand "bad operation" (run (header 4)) "refuse invalid-wire"
  demand "short prefix" (run "SVO".toUTF8) "refuse invalid-wire"
  demand "field truncation" (run (header 0 ++ word 64 ++ "f".toUTF8)) "refuse invalid-wire"
  demand "unsafe revision" (run (header 0 ++ fields {second with revision := 9007199254740992})) "refuse invalid-wire"
  demand "oversized request" (run ⟨Array.replicate (maxBytes+1) 0⟩) "refuse limits.exceeded"
  demand "short pins" (reply 0 pin) "refuse invalid-wire"
  demand "live" (reply 1 (pin ++ code ++ header 0 ++ fields first)) "refuse invalid-arguments"
  IO.println "Verified observer continuity, persisted tuple compatibility, successor checks, labels, and bounded framing."
