import SafeVote.Format2.WriteInOpening

/-! Independent §10.2 integer share transcripts. Python hashlib, modular pow and
literal CBOR encodings produced the fourteen challenges for the public test
polynomial 7 + 2i, guardian indices 1 and 3, and proof nonces 49i + t.
The first ciphertext is a mark, followed by three two-chunk text slots. -/
open SafeVote SafeVote.Profile SafeVote.Format2 WriteInOpening

private def challenges1 : List Nat := [
    0x9c91dd09c218706294df4dd283885d505190ebc2973e68a1a3d2bb54860366ab,
    0x5a294a1e92ae86aef4339633acc06c4af7027b79af6803847bef0bb99624202a,
    0x9533dd7497c2df4e1499cda3091f55f1a211544057ea076fd72e75debf6a499f,
    0xb5917429b919abdb6ca8b42646a50813e577cf12eae3ee5ed3c810ba46356661,
    0xc3d49a5fc483e317545ad8e67994f12510af466a5cc6c2377784fb76d081f110,
    0x0e17c152f66cfefcfc5c38b1760de883ed143263bfc61b524b0d07ec61e2905b,
    0x4cc6545e16f43886d436f69e8b295fa1499c5ffa2c32afb7ec13f1cfb3c73f6c]

private def challenges3 : List Nat := [
    0x3e4ed2b92670157bd7e771b3e211bc1226f7496edc3f5a73f0183c5779d7c6cc,
    0x5ac3cc35c9afce68efac6981dc242927608c5b2f2d5eaa505be7a2d26377eaf9,
    0x4b97fddd9d382ea50cdca05a02211a0e0aefe7bae7e242d80111da536005e0df,
    0xf727932dc8c41a4c3ced7d618c9ece3d0ec823f071010f0d308c50d8d735783e,
    0x798f80e35ac53d11eb02691c5c6e348f18ddbaffd7dea883607243382fb745ab,
    0x59b618d40f27c78a058ef7ee8bac07bb6e75a5e503e2163fcf219a71324330bc,
    0x4144eb74ddbfeaca6530581e4b0cd242933568b5b42723e90d2fbbd232cc2a67]


private def d (b : UInt8) : Digest :=
  ⟨⟨Array.replicate 32 b⟩, by simp [ByteArray.size]⟩

private def fixture : Row :=
  ([1,0x4a6f,0x6500,0xc3a9,0,65536,0] : List Nat).zipIdx.toArray.map fun (x,t) =>
    (point (power g (t+9)), point (power g (7*(t+9)+x)))

private def guardian (i : UInt64) (cs : List Nat) : Guardian :=
  let s := 7 + 2 * i.toNat
  (i, cs.zipIdx.toArray.map fun (c,t) =>
    (point (power g ((t+9)*s)), scalar c, scalar ((49*i.toNat + t + q - c*s % q) % q)))

private def unpack {α} (v : Check α) : IO α := match v with
  | .error e => throw (IO.userError e)
  | .ok x => pure x

private def refuse {α} (v : Check α) (reason : String) : IO Unit := match v with
  | .error e => unless e == reason do throw (IO.userError s!"wanted {reason}, got {e}")
  | .ok _ => throw (IO.userError s!"expected {reason}")

def main : IO Unit := do
  let keys ← unpack (ElectionContext.Keys.read 3 (point (power g 7))
    ([1,2,3].map fun i => point (power g (7+2*i))))
  let a := guardian 1 challenges1
  let b := guardian 3 challenges3
  let s : Scope := ⟨d 1, d 2, d 3, 6⟩
  let l : WriteInChunks.Layout := ⟨1,3,3⟩
  let check := fun (scope : Scope) first slot row gs => verify scope keys 2 l first slot row gs
  let good := check s 1
  for (slot,expected) in [(0,some "Joe"),(1,some "é"),(2,none)] do
    let opened ← unpack (good slot fixture [a,b])
    unless opened.name == expected do throw (IO.userError "wrong text for the slot")
  unless word 1 1 == some 0 && word 1 (power g 65535) == some 65535 do
    throw (IO.userError "16-bit endpoint")
  for changed in [{s with code := d 0},{s with canvassRoot := d 0},{s with unit := d 0},
      {s with row := 5}] do
    refuse (check changed 1 0 fixture [a,b]) "proof.share"
  -- Move the ciphertext AND its two authentic factors to a different absolute position.
  let swap := fun (gs : Guardian) => (gs.1, gs.2.swapIfInBounds 1 2)
  refuse (good 0 (fixture.swapIfInBounds 1 2) [swap a,swap b]) "proof.share"
  let x := fixture[1]!
  refuse (good 0 (fixture.set! 1 (x.1,point g)) [a,b]) "proof.share"
  refuse (good 0 (fixture.set! 1 (zeros 511,x.2)) [a,b]) "suite.element"
  refuse (good 0 (fixture.set! 1 (point p,x.2)) [a,b]) "suite.element"
  let f := a.2[1]!
  for corrupt in [(point g,f.2), (f.1,scalar 0,f.2.2), (f.1,f.2.1,scalar 0)] do
    refuse (good 0 fixture [(1,a.2.set! 1 corrupt),b]) "proof.share"
  refuse (good 0 fixture [(1,a.2.set! 1 (f.1,scalar q,f.2.2)),b]) "suite.element"
  -- Independent signed open-rows may be supplied in either guardian order.
  let reordered ← unpack (good 0 fixture [b,a])
  unless reordered.name == some "Joe" do throw (IO.userError "guardian order")
  for gs in [[a], [a,a], [a,(4,b.2)], [a,(0,b.2)], [a,(3,b.2.pop)]] do
    refuse (good 0 fixture gs) "tally.quorum"
  refuse (good 3 fixture [a,b]) "tally.opened"
  refuse (check s 2 0 fixture [a,b]) "tally.opened"
  IO.println "Opened integer write-in slots from their final-row share proofs, including a true missing log."
