import SafeVote.Helios
import SafeVote.ElectionGuard.Context
import SafeVote.Remote
import SafeVote.JsonDecode

/-! Direct model checks against upstream examples and independent Python answers. -/
open Lean SafeVote SafeVote.JsonDecode

private def accept (result : Except String α) : IO α :=
  match result with
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refuse (wanted : String) (result : Except String α) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def pair (value : Json) : IO Helios.Ciphertext := do
  let .arr #[a, b] := value | throw (IO.userError "missing ciphertext")
  return ⟨← accept (decimal a), ← accept (decimal b)⟩

private def checkProducts (cases : Array Json) : IO Unit := do
  unless cases.size == 3 do throw (IO.userError "expected three upstream Helios choices")
  for row in cases do
    let .arr #[a, b, c, d] := row | throw (IO.userError "missing product vector")
    let choice ← pair a
    let original ← pair b
    let second ← pair c
    accept (Helios.checkProduct [choice] original)
    accept (Helios.checkProduct [choice, second] (← pair d))
    refuse "product-mismatch" (Helios.checkProduct [choice, second] original)
  accept (Helios.checkProduct [] ⟨1, 1⟩)
  for value in [0, Helios.p, Helios.p - 1] do
    refuse "invalid-group-element" (Helios.checkProduct [⟨value, 1⟩] ⟨1, 1⟩)
    refuse "invalid-group-element" (Helios.checkProduct [] ⟨1, value⟩)
  refuse "invalid-decimal" (decimal (.str "01"))
  refuse "batch-limit" (Helios.checkProduct (List.replicate 1025 ⟨1, 1⟩) ⟨1, 1⟩)

open SafeVote.ElectionGuard in
private def checkContexts (group : Group) (cases : Array Json) : IO Unit := do
  unless cases.size == 10 do throw (IO.userError "missing ElectionGuard context vectors")
  for row in cases, i in [:cases.size] do
    let .arr #[n, k, manifest, hp, hb] := row | throw (IO.userError "missing HMAC vector")
    let c : Context := ⟨"2.1.0", group, ← accept n.getNat?, ← accept k.getNat?,
      ← accept (hexBytes manifest), ← accept (hexBytes hp), ← accept (hexBytes hb)⟩
    accept (checkContext c)
    if i != 0 then continue
    unless hp == .str "944286970eafdb6f347f4eb93b30d48fa3edcc89bfbaea6f5ae8f29afb05ddce" &&
        hb == .str "f7a7d708ab6371d1a491ea82de62f47bbe732d23ab627499487fe491de459fe2" do
      throw (IO.userError "changed ElectionGuard 2.1 known answer")
    refuse "unsupported-eg-version" (checkContext { c with version := "2.0.0" })
    for bad in [{group with p := .empty}, {group with q := ⟨Array.replicate 32 0⟩},
        {group with g := ⟨Array.replicate 512 255⟩}] do
      refuse "nonstandard-group" (checkContext { c with group := bad })
    for bad in [{c with guardians := 2^31}, {c with quorum := 0}, {c with quorum := 6}] do
      refuse "invalid-quorum" (checkContext bad)
    refuse "parameter-hash-mismatch" (checkContext { c with quorum := 4 })
    refuse "parameter-hash-mismatch" (checkContext { c with claimedParameterHash := ⟨Array.replicate 32 1⟩ })
    refuse "base-hash-mismatch" (checkContext { c with claimedBaseHash := ⟨Array.replicate 32 255⟩ })
    refuse "base-hash-mismatch" (checkContext { c with manifest := ⟨#[255, 0]⟩ })
    refuse "manifest-limit" (checkContext { c with manifest := ⟨Array.replicate 65537 0⟩ })

open SafeVote.Remote in
private def checkHistories (cases : Array Json) : IO Unit := do
  let election := "demo-epoch"
  let check := fun events => checkHistory election events
  let submit := fun credential ballot => Submission.mk election credential ballot
  let compare := fun events expected superseded => do
    let history ← accept (check events)
    let final := effective history.submissions
    unless final.map Submission.ballot == expected && history.submissions.length - final.length == superseded do
      throw (IO.userError "incorrect final submissions or superseded count")
  compare [submit "credential-a" "ballot-first", submit "credential-b" "ballot-other",
    submit "credential-a" "ballot-replacement"] ["ballot-other", "ballot-replacement"] 1
  unless cases.size == 6 do throw (IO.userError "missing remote history vectors")
  for row in cases do
    let .arr #[tags, expected, count] := row | throw (IO.userError "missing history vector")
    let credentials : List String ← accept (fromJson? tags)
    let events := credentials.zipIdx.map fun (tag, i) => submit tag (toString i)
    compare events (← accept (fromJson? expected)) (← accept (fromJson? count))
  let event := submit "tag" "ballot"
  refuse "duplicate-record" (check [event, event])
  refuse "duplicate-record" (check [event, submit "other" "ballot"])
  refuse "election-mismatch" (check [event, ⟨"other-election", "tag", "other-ballot"⟩])
  refuse "invalid-remote-id" (check [submit "" "ballot"])
  refuse "batch-limit" (check (List.replicate 1025 event))

def main : IO Unit := do
  let vectors ← IO.Process.run { cmd := "python3", args := #["tests/research_vectors.py"] }
  let .arr #[.arr products, .arr #[p, q, g], .arr contexts, .arr histories] ← accept (Json.parse vectors)
    | throw (IO.userError "missing research vectors")
  checkProducts products
  checkContexts ⟨← accept (hexBytes p), ← accept (hexBytes q), ← accept (hexBytes g)⟩ contexts
  checkHistories histories
  IO.println "Helios ciphertext products, ElectionGuard contexts and last-authorized histories passed."
