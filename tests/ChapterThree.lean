import SafeVote.Format2.Ceremony
import SafeVote.Format2.BallotsRow
import SafeVote.Format2.MixRow
import SafeVote.Format2.MixUnits
import SafeVote.Format2.Readiness
import SafeVote.Format2.WriteInOpening
import SafeVote.Format2.ShuffleTranscript

/-! Replay the integer §3.2 context chain, §3.3 proof statements and structural identifiers against the
separate CBOR and SHA-256 implementation in chapter-three.ts. Each case has
an exact byte comparison and a control changing a single field. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private structure ChapterVector where
  id : String
  preimage : String
  hash : String
  challenge : String

private def vectors : IO (List ChapterVector) := do
  let data ← IO.Process.run {cmd := "node", args := #["tests/chapter-three.ts"]}
  let rows ← (data.trimAscii.toString.splitOn "\n").mapM fun line => do
    let [id, b, h, c] := line.splitOn " " | throw (IO.userError "malformed chapter 3 vector")
    return (⟨id, b, h, c⟩ : ChapterVector)
  unless rows.length == 48 && (rows.map ChapterVector.id).eraseDups.length == 48 do
    throw (IO.userError "expected 48 distinct chapter 3 vectors")
  return rows

private def check (vs : List ChapterVector) (id : String) (changed : Bool) (raw digest : Bytes)
    (challenge : Option Nat := none) : IO Unit := do
  let name := if changed then id ++ "-flipped" else id
  let some v := vs.find? (·.id == name) | throw (IO.userError s!"missing {name}")
  let hex := Hash.Sha256.Hex.encode
  unless hex raw == v.preimage do throw (IO.userError s!"{name} preimage")
  unless hex digest == v.hash && sha raw == digest do throw (IO.userError s!"{name} digest")
  unless (challenge.map (fun c => hex (scalar c))).getD "-" == v.challenge do
    throw (IO.userError s!"{name} reduced scalar")

private def domain (label : String) (fields : List Cbor.Value) : Bytes :=
  ("sv2/" ++ label).toUTF8.push 0 ++ Cbor.encode (.array fields)

private def sample (offset : Nat) (changed := false) : Digest :=
  ⟨⟨(Array.range 32).map fun i =>
    let b := (offset + i).toUInt8
    if changed && i == 0 then b ^^^ 1 else b⟩, by simp [ByteArray.size]⟩

private def e (n : Nat) := point (power g n)

private def contextAndProofs (vs : List ChapterVector) : IO Unit := do
  let keys ← IO.ofExcept (ElectionContext.Keys.read 3 (e 7) ([10, 13, 16].map e))
  let hd := ElectionContext.definition (sample 0)
  let hr := ElectionContext.roll hd (sample 32)
  let hk := ElectionContext.election (sample 0) (sample 32) (sample 64) keys
  let first := ElectionContext.state hk [sample 96]
  let second := ElectionContext.state hk [sample 96, sample 128]
  unless ElectionContext.state hk [] == hk do throw (IO.userError "state zero differs from election code")
  let binding : BallotHeader.Binding := ⟨second, sample 160, sample 192, 1, .of "west"⟩
  let hb := binding.digest
  for changed in [false, true] do
    let record := if changed then {SuiteSpec.int4096 with orderBits := 257} else SuiteSpec.int4096
    let raw := domain "suite" [SuiteSpec.codec.enc record]
    -- The changed descriptor exercises raw H. The registered suite has the fixed order width.
    check vs "suite" changed raw (if changed then sha raw else ElectionContext.suite.val)
    check vs "definition" changed (domain "definition" [.bytes ElectionContext.suite.val,
      .bytes (sample 0 changed).val]) (ElectionContext.definition (sample 0 changed)).val
    check vs "roll" changed (domain "roll" [.bytes hd.val, .bytes (sample 32 changed).val])
      (ElectionContext.roll hd (sample 32 changed)).val
    check vs "keys" changed (ElectionContext.keysInput hr (sample 64 changed) keys)
      (ElectionContext.election (sample 0) (sample 32) (sample 64 changed) keys).val
    check vs "state-1" changed (ElectionContext.stateInput hk (sample 96 changed))
      (ElectionContext.state hk [sample 96 changed]).val
    check vs "state-2" changed (ElectionContext.stateInput first (sample 128 changed))
      (ElectionContext.state hk [sample 96, sample 128 changed]).val
    let b := {binding with revision := if changed then 2 else 1}
    check vs "ballot" changed b.input b.digest.val

    let ct : Cipher := ⟨power g 2, power g 3⟩
    let branches := [e 4 ++ e 5, e 6 ++ e 7]
    let sel : ContestProof.Scope := ⟨hb, .of "mayor", .selection (if changed then 1 else 0)⟩
    let lim : ContestProof.Scope := ⟨hb, .of "mayor", .limit⟩
    let verify := fun id raw c => check vs id changed raw (sha raw) (some c)
    let raw := sel.input ct 1 branches
    verify "selection" raw (int4096.challenge raw)
    let raw := lim.input ct (if changed then 2 else 1) branches
    verify "limit" raw (int4096.challenge raw)

    -- With c=0 and v=5, the verifier reconstructs g^5 and (g^2)^5.
    let uv := e 5 ++ e 10
    let factor : SumShares.Factor := (e 4, scalar 0, scalar 5)
    let sum : SumShares.Scope := ⟨hk, sample 0, .of "mayor", 0, if changed then 0 else 1, 1⟩
    verify "share-sum" (sum.input (e 10) ct (e 4) uv) (sum.challenge (e 10) ct factor)
    let opened : WriteInOpening.Scope := ⟨hk, sample 0, sample 32, if changed then 1 else 0⟩
    let raw := domain "share" [.bytes hk.val, .bytes opened.canvassRoot.val,
      .array [.text "open", .bytes opened.unit.val, .uint opened.row, .uint 1], .uint 1,
      .bytes (e 10), ContestProof.ciphertext ct, .bytes (e 4), ContestProof.commitment uv]
    verify "share-open" raw (WriteInOpening.challenge opened 1 1 (e 10) ct factor)
    let i : UInt64 := if changed then 2 else 1
    verify "ready" (Readiness.input hk i (e 10) (e 2) (e 4) uv)
      (Readiness.challenge hk i (e 10) (e 2) (e 4) (scalar 0) (scalar 5))
    let raw := GuardianProof.input hd i [e 7, e 3] ⟨Array.replicate 1665 0x42⟩ [e 4, e 5]
    verify "guardian" raw (int4096.challenge raw)

/-- Rebuild the structural field arrays separately from the reference encoder.
Use the protocol functions for each public identifier. Private openings are
checked against the office fixtures in DerivationAnswers.lean. -/
private def identifiers (vs : List ChapterVector) : IO Unit := do
  let code := sample 0
  let unit := sample 32
  let hd := ElectionContext.definition code
  let one := sample 64
  let two := sample 96
  let ids := fun (ds : List Digest) => Cbor.Value.array (ds.map fun d => .bytes d.val)
  for changed in [false, true] do
    let header : BallotHeader := ⟨sample 160, sample 192, 2, if changed then 2 else 1, .of "west",
      ⟨[(.of "mayor",one)], by decide⟩, ⟨.empty, by decide⟩⟩
    let raw := BallotHeader.signingInput 1 code header
    check vs "tracker" changed raw (sha raw)
    let raw := domain "reg-commit" [.bytes code.val, .text (if changed then "registry-7" else "registry-007")]
    check vs "reg-commit" changed raw (sha raw)
    let raw := domain "evidence-commit" [.bytes code.val, .array [.text "in-person", .text "registrar",
      .bytes unit.val, .uint (if changed then 257 else 256)]]
    check vs "evidence-commit" changed raw (sha raw)
    let raw := domain "mix-unit" [.bytes code.val, .text "town", .array [.text "mayor", .text "judge"],
      .uint (if changed then 1 else 0)]
    check vs "mix-unit" changed raw (MixUnits.digest code (.of "town") [.of "mayor",.of "judge"] changed).val
    let order := if changed then [two,one] else [one,two]
    check vs "mix-input" changed (domain "mix-input" [.bytes code.val, .bytes unit.val, ids order])
      (MixRow.firstInput code unit order).val
    let row : WriteInOpening.Row := #[(e 1,e 2),(e 3,e 4)]
    let ordered := if changed then row.reverse else row
    check vs "audit-id" changed (domain "audit-id" [.bytes code.val, .bytes unit.val,
      .array (ordered.toList.map fun (x,y) => .array [.bytes x, .bytes y])]) (BallotsRow.auditId code unit ordered).val
    let ready := sample 0 changed
    check vs "ready-base" changed (domain "ready-base" [.bytes ready.val]) (ReadyBase.seed ready).val
    let commits := [one,two]
    let shares := [unit,sample 112]
    let finals := [sample 128,sample 160]
    let orderedShares := if changed then shares.reverse else shares
    let orderedFinals := if changed then finals.reverse else finals
    check vs "guardian-record" changed (domain "guardian-record" [.bytes hd.val, ids commits, ids orderedShares])
      (Ceremony.record hd commits orderedShares).val
    check vs "ceremony" changed (domain "ceremony" [.bytes hd.val, ids commits, ids shares, ids orderedFinals])
      (Ceremony.ceremonyHash hd commits shares orderedFinals).val

private def readArray : Cbor.Value → IO (List Cbor.Value)
  | .array xs => pure xs
  | _ => throw (IO.userError "expected shuffle vector array")

private def unpack (raw : Bytes) := do
  let .ok v := Cbor.decode ⟨16, 1024 * 1024⟩ raw | throw (IO.userError "invalid shuffle vector CBOR")
  readArray v

private def readRows (raw : Bytes) : IO ShuffleTranscript.Rows := do
  (← unpack raw).mapM fun row => do
    (← readArray row).mapM fun pair => do
      let [.bytes a, .bytes b] ← readArray pair | throw (IO.userError "invalid ciphertext pair")
      return (a, b)

private def asDigest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid shuffle vector digest")

private def shuffle (vs : List ChapterVector) : IO Unit := do
  let data ← IO.Process.run {cmd := "node", args := #["tests/shuffle-transcript-vector.ts"]}
  let some [code, root, unit, input, key, before, after, rawProof, rawBases, _, _] :=
    (data.trimAscii.toString.splitOn "\n").mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "malformed shuffle fixture")
  let ctx : ShuffleTranscript.Context :=
    ⟨← asDigest code, ← asDigest root, ← asDigest unit, 0, 1, ← asDigest input, key⟩
  let prior ← readRows before
  let next ← readRows after
  let proof ← IO.ofExcept (ShuffleProof.read 3 2 rawProof)
  let bases ← (← unpack rawBases).mapM fun x => do
    let .bytes b := x | throw (IO.userError "invalid shuffle generator")
    return b
  let s := ShuffleTranscript.statement ctx bases prior next
  let p := Cbor.Value.array (proof.permutation.map Cbor.Value.bytes)
  let chain := Cbor.Value.array (proof.chain.map Cbor.Value.bytes)
  let batch := ShuffleTranscript.batchFor s proof
  let .array (.bytes t1 :: rest) ← IO.ofExcept
    (ShuffleCommitments.reconstruct prior next key bases proof batch)
    | throw (IO.userError "unexpected shuffle commitment shape")
  for changed in [false, true] do
    let i := if changed then 1 else 0
    let some c := batch[i]? | throw (IO.userError "missing batch scalar")
    let raw := domain "mix-batch" [s, p, .uint i.toUInt64]
    check vs "mix-batch" changed raw (sha raw) (some c)
    let t := Cbor.Value.array (.bytes (if changed then point (mul (num t1) g) else t1) :: rest)
    let raw := domain "mix" [s, p, chain, t]
    check vs "mix" changed raw (sha raw) (some (ShuffleTranscript.challengeFor s proof t))

def main : IO Unit := do
  let vs ← vectors
  contextAndProofs vs
  shuffle vs
  identifiers vs
  IO.println "Chapter 3 integer preimages, structural digests and proof scalars matched all 48 known answers."
