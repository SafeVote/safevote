import SafeVote.Format2.CeremonyShare

/-! Synthetic public data. A standalone Node 26.12.1 script encoded the
    literal CBOR, signed with an ephemeral ML-DSA-65 and P-384 key pair, and
    verified both halves. The three base64 lines are its public key, the
    signed body and a signature on the same bytes under ceremony-commit.
    The archive digest covers 1,713 dummy bytes, not an encrypted share. -/

open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.CeremonyShare

private def inputHex := String.join [
  "7376322f69640084582070c9d15a8797e63164d15865ffc4b9634c368a81daea29c45916a51f6ab30d10",
  "6e636572656d6f6e792d7368617265018302015820b1e2a7c73ffb36e8831283648c2827e64f59d9c69bdc6ee78a8bffb67d727c18"]

private def entryHex := String.join [
  "866e636572656d6f6e792d736861726501015820e0c11ddc4b6c2fb3989a6b24532f2f4b8c2a62f59887d192a5e5b75d35dbeb00",
  "5820f9f23158ba75d79baa719b7574e345319b054e796730497a14884b0406d09afb820201"]

private def sample (x : UInt8) : Digest :=
  ⟨⟨Array.replicate 32 x⟩, by simp [ByteArray.size]⟩

-- Only guardian 2 signs here. Other slots have distinct test components.
private def points := Sig.Ecdsa.P384.multiplesAffine 14
private def key (i : Nat) (record := false) : Authorities.SigKey :=
  let ec := match points[i]? with
    | some (.affine x y) => (⟨#[4]⟩ : Bytes) ++ fixed 48 x ++ fixed 48 y
    | _ => ByteArray.empty
  let pub := fixed 1952 i ++ ec ++ if record then fixed 48 i else .empty
  ⟨if record then .of "mldsa65-p384-slh192s" else .of "mldsa65-p384", pub⟩

private def roster (sender : Bytes) : Authorities.Block :=
  ⟨⟨key 1,key 2 true⟩, ⟨key 3,key 4 true⟩, ⟨"log.example/test",key 5⟩,
   [⟨"one.example", key 6, key 7 true⟩], 1, [⟨key 8,key 9 true⟩], 1, 2,
   [⟨1,key 10,key 11 true,.of "a"⟩, ⟨2,⟨.of "mldsa65-p384",sender⟩,key 13 true,.of "b"⟩]⟩

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error reason => throw (IO.userError reason)

private def refused {α} (result : Check α) (reason : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {reason}")
  | .error e => unless e == reason do throw (IO.userError s!"expected {reason}, got {e}")

private def evidence (hd : Digest) (b : Body) : Evidence :=
  let wire := codec.encode b
  let digest := fun bs => (⟨sha bs, Log.sha_size _⟩ : Digest)
  ⟨⟨.of "ceremony-share", 1, true, digest (signingInput 1 hd b), digest wire, publicFields b⟩, wire⟩

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/ceremony-share.txt"
  let [sender,wire,other] ← lines.toList.mapM fun s => do
      let some b := Log.readBase64 s.toUTF8 | throw (IO.userError "bad base64")
      pure b
    | throw (IO.userError "bad share fixture")
  let some entryRaw := Hash.Sha256.Hex.decode? entryHex | throw (IO.userError "entry hex")
  let entry ← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ entryRaw)
  let d := sample 0x11
  let hd := ElectionContext.definition d
  let a := roster sender
  let e : Evidence := ⟨entry,wire⟩
  let accepted ← unwrap (verify 1 d a 2 1 e)
  let b := accepted.body
  unless Hash.Sha256.Hex.encode (signingInput 1 hd b) == inputHex &&
      b.wrappedDigest.val == sha ⟨Array.replicate 1713 0x2a⟩ &&
      accepted.sender.key.pub == sender && codec.encode b == wire do
    throw (IO.userError "wrong ceremony-share transcript or guardian")
  let check := verifyWith 1 d a accepted.valid
  refused (check 1 2 e) "ceremony.incomplete"
  for (i,j) in [(0,1),(2,0),(2,2),(3,1),(2,3)] do
    refused (check i j (evidence hd {b with sender := i, recipient := j})) "ceremony.incomplete"
  refused (check 1 2 (evidence hd {b with sender := 1, recipient := 2})) "ceremony.signature"
  refused (check 2 1 (evidence hd {b with wrappedDigest := sample 1})) "ceremony.signature"
  for sig in [other, b.signature.val.extract 0 3404, b.signature.val.push 0,
      b.signature.val.set! 0 (b.signature.val[0]! ^^^ 1),
      b.signature.val.set! 3404 (b.signature.val[3404]! ^^^ 1)] do
    if fits : sig.size ≤ headerLimit then
      refused (check 2 1 (evidence hd {b with signature := ⟨sig,fits⟩})) "ceremony.signature"
    else throw (IO.userError "bad test signature")
  let [g1,g2] := a.guardians | throw (IO.userError "roster")
  let swapped := {a with guardians := [{g1 with key := g2.key}, {g2 with key := g1.key}]}
  refused (verify 1 d swapped 2 1 e) "ceremony.signature"
  refused (verify 1 d {a with guardians := [g1,{g2 with key := g2.recordKey}]} 2 1 e)
    "definition.registry"
  refused (bind 1 d entry wire) "row.id"
  refused (bind 2 hd entry wire) "row.unknown-critical"
  refused (bind 1 hd {entry with rowType := .of "ceremony-commit"} wire) "row.unknown-critical"
  refused (bind 1 hd {entry with critical := false} wire) "encoding.shape"
  refused (bind 1 hd {entry with publicFields := [.uint 1,.uint 2]} wire) "row.public"
  refused (bind 1 hd entry (wire.push 0)) "row.body-digest"
  refused (bind 1 hd entry (zeros (headerLimit+1))) "row.oversize"
  let bad := Cbor.encode (.array [.uint 2,.uint 1,.bytes (zeros 31),.bytes .empty])
  refused (bind 1 hd {entry with bodyDigest := ⟨sha bad,Log.sha_size _⟩} bad) "encoding.shape"
  IO.println "Ceremony share matched the sender, direction, digest and signature context."
