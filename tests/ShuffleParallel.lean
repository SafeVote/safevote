import SafeVote.Format2.ShuffleParallel

/-! Compare the ordered output with the independent 955×1 prover's complete
generator list. Invoke with the directory from tests/large-shuffle-vector.ts
and an optional worker count (zero or one selects the serial baseline). -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "wrong context digest width")

private def matchClaim (derived claimed : List Bytes) : Check Unit :=
  require (derived == claimed) "proof.shuffle"

-- SHA-256 of the first four concatenated 512-byte points from the
-- independent TypeScript prover (tests/large-shuffle-vector.ts).
private def small : IO Unit := do
  let d (byte : UInt8) : Digest := ⟨⟨Array.replicate 32 byte⟩,by simp [ByteArray.size]⟩
  let c : ShuffleTranscript.Context := ⟨d 1,d 2,d 3,0,1,d 4,point (power g 19)⟩
  let expected := "0d6ea6e1e71393b4074a0bd7c3a38540e6200e7deb7dc04034716bc04b860459"
  -- Compare the compiled fixed chain with the original membership test.
  for i in [:4] do
    let seed := ContestProof.digest (ShuffleTranscript.generatorInput c i)
    let direct ← IO.ofExcept (ReadyBase.hashToGroup seed)
    let selected ← IO.ofExcept (ShuffleTranscript.generatorAt c i)
    unless direct == selected do throw (IO.userError s!"generator mismatch at {i}")
  for workers in [0,1,2,3,8,64] do
    let bases ← IO.ofExcept (ShuffleParallel.generatorsWithin workers 50000 c 3)
    unless bases.length == 4 && Hash.Sha256.Hex.encode (sha (join bases)) == expected do
      throw (IO.userError "small generator vector mismatch")
    let .error "proof.shuffle" := matchClaim bases (bases.set 3 (point g))
      | throw (IO.userError "substituted small generator accepted")
    let .error "limits.exceeded" := ShuffleParallel.generatorsWithin workers 2 c 3
      | throw (IO.userError "expected dimension refusal")
  IO.println "Four independent generators matched with worker settings 0, 1, 2, 3, 8 and 64."

def main (args : List String) : IO Unit := do
  small
  if args.isEmpty then return
  let (dir,workers) ← match args with
    | [dir] => pure (System.FilePath.mk dir,8)
    | [dir,w] => do
      let some count := w.toNat? | throw (IO.userError "expected worker count")
      pure (System.FilePath.mk dir,count)
    | _ => throw (IO.userError "expected FIXTURE_DIRECTORY [WORKERS]")
  let load := fun (name : String) => IO.FS.readBinFile (dir / name)
  let c : ShuffleTranscript.Context := ⟨← digest (← load "code.bin"), ← digest (← load "root.bin"),
    ← digest (← load "unit.bin"), 0, 1, ← digest (← load "input.bin"), ← load "key.bin"⟩
  let .ok (.array fields) := Cbor.decode ⟨2,1048576⟩ (← load "bases.cbor")
    | throw (IO.userError "invalid canonical generator vector")
  unless fields.length == 956 do throw (IO.userError "expected one base and 955 row generators")
  let claimed ← fields.mapM fun field => do
    let .bytes b := field | throw (IO.userError "missing generator bytes")
    unless b.size == 512 do throw (IO.userError "wrong generator width")
    return b
  let start ← IO.monoMsNow
  let derived ← IO.ofExcept (ShuffleParallel.generatorsWithin workers 50000 c 955)
  let elapsed := (← IO.monoMsNow) - start
  IO.ofExcept (matchClaim derived claimed)
  -- Substitute a different valid subgroup point; length, width and context stay fixed.
  let a :: _ := claimed | throw (IO.userError "missing chain base")
  let .error "proof.shuffle" := matchClaim derived (claimed.set 955 a)
    | throw (IO.userError "substituted generator accepted")
  IO.println s!"rows=955 generators=956 workers={workers} generatorMs={elapsed} matched; substituted generator refused"
