import SafeVote.Format2.CeremonyCommit

/-! Independent, synthetic §9.2 fixture. Python pow and hashlib over literal
CBOR produced the two commitments, responses, row id and body digest. Node
crypto signed the statement with temporary ML-DSA-65 and secp384r1 keys
(RFC 10073 representative, row context and fixed-width ECDSA). The second
signature authenticates an intentionally false challenge. Only public bytes
are retained. Unused roster keys and transport bytes are placeholders. -/

open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.CeremonyCommit

private def key64 := String.join [
  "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"]

private def signature64 := String.join [
  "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",
  "BfcEUBBdBavyup4eNV4R2yQfh5lz"]

private def badProof64 := String.join [
  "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",
  "cAdK7ENKnJHJHBM+PWem7qYYT+8O"]

private def vector (s : String) : IO Bytes := do
  let some v := Log.readBase64 s.toUTF8 | throw (IO.userError "bad test fixture")
  return v

private def sample (n : UInt8) : Digest :=
  ⟨⟨Array.replicate 32 n⟩, by simp [ByteArray.size]⟩

private def points := Sig.Ecdsa.P384.multiplesAffine 13

private def key (i : Nat) (record := false) : Authorities.SigKey :=
  let point := match points[i]? with
    | some (.affine x y) => (⟨#[4]⟩ : Bytes) ++ fixed 48 x ++ fixed 48 y
    | _ => ByteArray.empty
  let pub := fixed 1952 i ++ point ++ if record then fixed 48 i else .empty
  ⟨if record then .of "mldsa65-p384-slh192s" else .of "mldsa65-p384", pub⟩

private def roster (pk : Bytes) : Authorities.Block :=
  ⟨⟨key 1, key 2 true⟩, ⟨key 3, key 4 true⟩, ⟨"log.example", key 5⟩,
    [⟨"witness.example", key 6, key 7 true⟩], 1, [⟨key 8, key 9 true⟩], 1, 2,
    [⟨1, key 10, key 11 true, .of "one"⟩,
     ⟨2, ⟨.of "mldsa65-p384", pk⟩, key 12 true, .of "two"⟩]⟩

private def digest (bytes : Bytes) : Digest := ⟨sha bytes, Log.sha_size _⟩
private def pin := sample 0x11
private def hd := ElectionContext.definition pin

private def evidence (b : Body) : Evidence :=
  let raw := codec.encode b
  let entry : LogEntry := ⟨.of "ceremony-commit", 1, true, digest (signingInput 1 hd b),
    digest raw, [.uint b.index]⟩
  ⟨entry, raw⟩

private def refuse {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}")
  | .error why => unless why == wanted do throw (IO.userError s!"expected {wanted}, got {why}")

def main : IO Unit := do
  let keys := roster (← vector key64)
  let b : Body := {
    index := 2
    commitments := [7, 13].map fun n => point (power g n)
    transportPub := ⟨⟨Array.replicate 1665 0xa5⟩, by simp [ByteArray.size]⟩
    challenge := scalar 0x66154c212c3005fc3fbf28646715251f54c3719767cc43d6678f8af19e3c43ef
    responses := [scalar 0x356aeb17caafd61a41c5e5412e6bfc24aea7e4dc296a25232b133364ac5a2251,
      scalar 0xd0eb2250c18fb230c34af2e6c3ed1d68b2133b4fbaa08e1cbdb5f1baf6f08886]
    signature := ← vector signature64
  }
  let e := evidence b
  unless Hash.Sha256.Hex.encode e.entry.id.val ==
      "030aa4027283e0a9838ca6f749e49cbf6c74854905705fbb039ed0c21d9430a0" &&
      Hash.Sha256.Hex.encode e.entry.bodyDigest.val ==
      "855afe85576444fcaeb457acd0a04a4091c60d2a1a41bfa8ec662de6ec7a2759" do
    throw (IO.userError "independent commitment ids")
  let result := verify 1 pin keys 2
  let .ok checked := result e | throw (IO.userError "signed commitment refused")
  unless checked.guardian.index == 2 && checked.guardian.key.pub == (← vector key64) &&
      codec.encode checked.body == e.body do throw (IO.userError "wrong roster selection")
  for i in [0, 1, 3] do refuse (verify 1 pin keys i e) "ceremony.incomplete"
  refuse (verify 1 (sample 0x12) keys 2 e) "row.id"
  refuse (verify 2 pin keys 2 e) "row.unknown-critical"
  refuse (result {e with entry := {e.entry with publicFields := [.uint 1]}}) "row.public"
  refuse (result {e with entry := {e.entry with critical := false}}) "encoding.shape"
  refuse (result {e with entry := {e.entry with rowType := .of "ceremony-final"}}) "row.unknown-critical"
  refuse (result {e with body := e.body.push 0}) "row.body-digest"
  let nonminimal := (⟨#[0x98, 5]⟩ : Bytes) ++ e.body.extract 1 e.body.size
  refuse (result ⟨{e.entry with bodyDigest := digest nonminimal}, nonminimal⟩) "encoding.not-shortest"
  refuse (result (evidence {b with signature := .empty})) "ceremony.signature"
  refuse (result (evidence {b with responses := []})) "encoding.shape"
  refuse (result (evidence {b with commitments := point 1 :: b.commitments})) "limits.exceeded"
  let bad := evidence {b with challenge := scalar 0, signature := ← vector badProof64}
  refuse (result bad) "proof.guardian"
  let [first, second] := keys.guardians | throw (IO.userError "fixture roster")
  let swapped := [{first with key := second.key}, {second with key := first.key}]
  refuse (verify 1 pin {keys with guardians := swapped} 2 e) "ceremony.signature"
  refuse (verify 1 pin {keys with guardians := [first, first]} 2 e) "definition.invalid"
  IO.println "Draft guardian commitment, roster and signatures passed"
