import SafeVote.Format2.CountPath
import SafeVote.Format2.Definition

/-! Signed sum-row framing, projection and authority tests. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b, h⟩
  throw (IO.userError "invalid digest")

private def fixture : IO (Authorities.Block × Digest × List Bytes) := do
  let lines ← IO.FS.lines "tests/fixtures/tally.txt"
  let fields ← lines.toList.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  let raw :: pin :: code :: _ := fields | throw (IO.userError "missing pins")
  let d ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) raw)
  return (d.election.authorities, ← digest code, fields)

private def entry (raw : Bytes) := unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw)

private def countPaths (signed : CountRow.Body) (raw : Bytes) : IO Unit := do
  let limits : Cbor.Limits := ⟨16, CountRow.maxBytes⟩
  let read := CountPath.codec.decode limits
  let .ok (.sum s) := read raw | throw (IO.userError "tagged reader lost signed sum")
  unless CountPath.codec.encode (.sum s) == raw && s.contestId == signed.contestId do
    throw (IO.userError "changed signed sum")
  -- Direct CDDL/CBOR answer; the final field is synthetic signature data.
  let some wire := Hash.Sha256.Hex.decode?
      "876463697479646f70656e820201818263416461018142face818266746573742d6841128182004134"
    | throw (IO.userError "open bytes")
  let .ok (.opened o) := read wire | throw (IO.userError "open row layout")
  let body := CountPath.Body.opened o
  let code : Digest := ⟨⟨Array.replicate 32 0⟩, by decide⟩
  let [.text contest,.text path] := CountPath.publicFields body | throw (IO.userError "open projection")
  unless CountPath.codec.encode body == wire && o.totals.val == [2, 1] &&
      o.writeIns.val.map (fun p => (p.1.val, p.2)) == [("Ada", 1)] &&
      contest == "city" && path == "open" &&
      Hash.Sha256.Hex.encode (sha wire) == "60dde204e78493430f730457b92bb938c437c7398209c72a63a5e412c8645994" &&
      Hash.Sha256.Hex.encode (sha (CountPath.signingInput 1 code body)) ==
        "61f0913407880b831fa0a0ffb26621f45464a61f977e7db709e1dff6d3877957" do
    throw (IO.userError "open row fields or digest")
  let .array (id :: _ :: openTail) := CountPath.codec.enc body | throw (IO.userError "open fields")
  let .array (_ :: _ :: sumTail) := CountRow.codec.enc signed | throw (IO.userError "sum fields")
  let [totals,writes,cert,prints,sigs] := openTail | throw (IO.userError "open tail")
  for bad in [id :: .text "sum" :: openTail, id :: .text "open" :: sumTail,
      id :: .text "other" :: openTail, [id, .text "open", .array [], writes, cert, prints, sigs],
      [id, .text "open", totals, writes, .array [.bytes .empty,.bytes .empty], prints, sigs],
      [id, .text "open", totals, .array [.array [.text "\n",.uint 1]], cert, prints, sigs],
      [id, .text "open", totals, writes, cert, prints, .array []]] do
    if (read (Cbor.encode (.array bad))).isOk then throw (IO.userError "accepted wrong count layout")
  if (CountRow.codec.decode limits wire).isOk then throw (IO.userError "sum verifier accepted open")

def main : IO Unit := do
  -- Independent share bytes: [index, [[h'', [h'', h'']]]]. The structural
  -- codec accepts the largest UInt64; the roster is checked by SumShares.
  let arrayHead : Bytes := ⟨#[0x82]⟩
  let tail : Bytes := ⟨#[0x81, 0x82, 0x40, 0x82, 0x40, 0x40]⟩
  let parseIndex := fun (wire : Bytes) => CountRow.shareCodec.decode ⟨16, 128⟩ (arrayHead ++ wire ++ tail)
  let .ok (largest, _) := parseIndex (⟨#[0x1b]⟩ ++ ⟨Array.replicate 8 0xff⟩)
    | throw (IO.userError "expected largest uint64")
  unless largest.toNat == 2^64 - 1 do throw (IO.userError "guardian index truncated")
  -- CBOR tag 2 represents 2^64, q and q+1 outside this wire profile. In
  -- particular, q+1 cannot enter interpolation under the same residue as 1.
  let qPrefix : Bytes := ⟨#[0xc2, 0x58, 0x20]⟩ ++ ⟨Array.replicate 31 0xff⟩
  for tagged in [⟨#[0xc2, 0x49, 1]⟩ ++ ⟨Array.replicate 8 0⟩, qPrefix.push 0x43,
      qPrefix.push 0x44] do
    let .error .majorType := parseIndex tagged | throw (IO.userError "expected tag refusal")

  let (a,code,fields) ← fixture
  let [e,raw] := (fields.drop 103).take 2 | throw (IO.userError "missing sum row")
  let [other,bad] := (fields.drop 118).take 2 | throw (IO.userError "missing wrong signer")
  let [empty,zero] := (fields.drop 141).take 2 | throw (IO.userError "missing empty count")
  let row ← entry e
  let verify := CountRow.verify a 1 code
  let valid ← unwrap (verify row raw)
  countPaths valid.body raw
  let [g] := valid.body.groups | throw (IO.userError "expected one group")
  let [cell] := g.group.cells | throw (IO.userError "expected one cell")
  let [(hash,value)] := valid.body.fingerprints | throw (IO.userError "missing fingerprint")
  unless valid.body.contestId.val == "city" && g.group.ballots == 2 &&
      cell.unitId.val == "ward" && cell.category.val == "voter" && g.totals == [1,1] &&
      g.shares.map Prod.fst == [1,2] && hash.val == "shake256-48" && value.size == 48 &&
      CountRow.codec.encode valid.body == raw do throw (IO.userError "wrong count projection")
  for (_,factors) in g.shares do
    unless factors.length == 2 && factors.all (fun (f,c,v) =>
      f.size == 512 && c.size == 32 && v.size == 32) do throw (IO.userError "wrong share shape")
  let noneCast ← unwrap (CountRow.verifyWith a valid.validated 1 code (← entry empty) zero)
  unless noneCast.body.groups.isEmpty do throw (IO.userError "invented a group")
  refused (verify (← entry other) bad) "row.signature"
  refused (verify {row with version := 2} raw) "row.unknown-critical"
  refused (verify {row with critical := false} raw) "encoding.shape"
  refused (verify {row with id := code} raw) "row.id"
  refused (verify {row with publicFields := [.text "city",.text "open"]} raw) "row.public"
  refused (verify row zero) "row.body-digest"

  -- Rebind each mutated body digest so the reader reaches its intended check.
  let replay := fun (bytes : Bytes) =>
    verify {row with bodyDigest := ContestProof.digest bytes} bytes
  refused (replay (raw.push 0)) "encoding.trailing"
  let .array [id,path,.array [.array [cells,n,totals,shares]],prints,.array [sig]] :=
      CountRow.codec.enc valid.body | throw (IO.userError "wrong signed fixture")
  let packet := fun (group : List Cbor.Value) (ss : List Cbor.Value) =>
    Cbor.encode (.array [id,path,.array [.array group],prints,.array ss])
  for group in [[.array [],n,totals,shares],[cells,n,.array [],shares],
      [cells,n,totals,.array []],[cells,n,totals,.array [.array [.uint 1,.array []]]],
      [cells,n,totals,.array [.array [.uint 1,.array [.array [.bytes .empty,.array []]]]]]] do
    refused (replay (packet group [sig])) "encoding.shape"
  let .array [.uint member,.bytes signature] := sig | throw (IO.userError "missing member signature")
  let changed := signature.set! 0 (signature[0]! ^^^ 1)
  let group := [cells,n,totals,shares]
  refused (replay (packet group [.array [.uint member,.bytes changed]])) "row.signature"
  refused (replay (packet group [])) "encoding.shape"
  refused (replay (packet group [sig,sig])) "row.signature"
  refused (replay (packet group [.array [.uint 1,.bytes .empty]])) "row.signature"
  refused (replay (packet [cells,.uint 3,totals,shares] [sig])) "row.id"
  let noBytes : CountRow.Field := ⟨.empty, by decide⟩
  let dup := (Cbor.Token.of "shake256-48", noBytes)
  let duplicates := {valid.body with prints := ⟨[dup,dup], by simp [CountRow.maxBytes]⟩}
  let doubled := CountRow.codec.encode duplicates
  refused (verify {row with
    id := ContestProof.digest (CountRow.signingInput 1 code duplicates),
    bodyDigest := ContestProof.digest doubled} doubled) "encoding.shape"
  IO.println "Verified signed sum and empty rows, nested groups, public fields and canvass authority"
