import SafeVote.Profile.P384Hash
import Hash.Sha256.Hex
import Lean.Data.Json

/-! Full affine output points for P384_XMD:SHA-384_SSWU_RO_ from
    https://www.rfc-editor.org/rfc/rfc9380.html#section-j.2.1 . The tag is the
    RFC's test tag. Both coordinates are independent known answers. -/

open SafeVote.Sig.Ecdsa (Point)
open SafeVote.Profile.P384 (hashToCurve hashToField mapToCurve)

private def vectors : List (String × Point) := [
  ("",
    .affine 0xeb9fe1b4f4e14e7140803c1d99d0a93cd823d2b024040f9c067a8eca1f5a2eeac9ad604973527a356f3fa3aeff0e4d83
      0x0c21708cff382b7f4643c07b105c2eaec2cead93a917d825601e63c8f21f6abd9abc22c93c2bed6f235954b25048bb1a),
  ("abc",
    .affine 0xe02fc1a5f44a7519419dd314e29863f30df55a514da2d655775a81d413003c4d4e7fd59af0826dfaad4200ac6f60abe1
      0x01f638d04d98677d65bef99aef1a12a70a4cbb9270ec55248c04530d8bc1f8f90f8a6a859a7c1f1ddccedf8f96d675f6),
  ("abcdef0123456789",
    .affine 0xbdecc1c1d870624965f19505be50459d363c71a699a496ab672f9a5d6b78676400926fbceee6fcd1780fe86e62b2aa89
      0x57cf1f99b5ee00f3c201139b3bfe4dd30a653193778d89a0accc5e0f47e46e4e4b85a0595da29c9494c1814acafe183c),
  (("q128_" ++ String.ofList (List.replicate 128 'q')),
    .affine 0x03c3a9f401b78c6c36a52f07eeee0ec1289f178adf78448f43a3850e0456f5dd7f7633dd31676d990eda32882ab486c0
      0xcc183d0d7bdfd0a3af05f50e16a3f2de4abbc523215bf57c848d5ea662482b8c1f43dc453a93b94a8026db58f3f5d878),
  (("a512_" ++ String.ofList (List.replicate 512 'a')),
    .affine 0x7b18d210b1f090ac701f65f606f6ca18fb8d081e3bc6cbd937c5604325f1cdea4c15c10a54ef303aabf2ea58bd9947a4
      0xea857285a33abb516732915c353c75c576bf82ccc96adb63c094dde580021eddeafd91f8c0bfee6f636528f3d0c47fd2)
]

private def rfcTag := "QUUX-V01-CS02-with-P384_XMD:SHA-384_SSWU_RO_"

private def generatorTag := "SV2-V01-with-P384_XMD:SHA-384_SSWU_RO_"

-- The inputs of generators 0, 1 and 2 in the independent shuffle fixture, in order.
private def generatorMessages : List String := [
  "5b25df07e2763219d00942e5d308a461f062574c6cd04d7b56c3bcdf7491e640",
  "37d55e4aae1b1fb2a710a04f2c65503dea3388a614c26810eb4d809ca54a651d",
  "297ae73cbedd917e77d79186d0dfc8070e1574d62e82d35213f4ed760cf42b98"
]

private def checkReference : IO Unit := do
  let json ← IO.ofExcept (Lean.Json.parse (← IO.FS.readFile "tests/fixtures/p384-hash.json"))
  let rows ← IO.ofExcept json.getArr?
  let expected := vectors.map (fun (msg, _) => (rfcTag, Hash.Sha256.Hex.encode msg.toUTF8)) ++
    generatorMessages.map (fun msg => (generatorTag, msg))
  unless rows.size == 8 && expected.length == 8 do throw (IO.userError "expected eight hash vectors")
  for (row, (tag, hex)) in rows.toList.zip expected do
    let fields ← IO.ofExcept row.getObj?
    let label ← IO.ofExcept (row.getObjValAs? String "description")
    let suppliedTag ← IO.ofExcept (row.getObjValAs? String "tag")
    let message ← IO.ofExcept (row.getObjValAs? String "message")
    let point ← IO.ofExcept (row.getObjValAs? String "point")
    unless fields.size == 4 && !label.isEmpty && suppliedTag == tag && message == hex do
      throw (IO.userError s!"unexpected fields, tag or message in hash vector {label}")
    let some bytes := Hash.Sha256.Hex.decode? message | throw (IO.userError s!"invalid hex in {label}")
    let some actual := hashToCurve tag.toUTF8 bytes | throw (IO.userError s!"hash-to-curve refused {label}")
    unless Hash.Sha256.Hex.encode (SafeVote.Profile.P384.suite.encode actual) == point do
      throw (IO.userError s!"compressed point differs from the independent reference for {label}")

def main : IO Unit := do
  let dst := rfcTag.toUTF8
  for (msg, expected) in vectors do
    unless hashToCurve dst msg.toUTF8 == some expected do
      throw (IO.userError s!"RFC 9380 J.2.1 mismatch for the {msg.utf8ByteSize}-byte message")
  -- The empty-message intermediate values distinguish an expansion error from a map error.
  let u0 := 0x25c8d7dc1acd4ee617766693f7f8829396065d1b447eedb155871feffd9c6653279ac7e5c46edb7010a0e4ff64c9f3b4
  let u1 := 0x59428be4ed69131df59a0c6a8e188d2d4ece3f1b2a3a02602962b47efa4d7905945b1e2cc80b36aa35c99451073521ac
  unless hashToField dst ByteArray.empty == some (u0,u1) do
    throw (IO.userError "RFC 9380 J.2.1 empty-message hash-to-field mismatch")
  for (u,expected) in [
      (u0, Point.affine 0xe4717e29eef38d862bee4902a7d21b44efb58c464e3e1f0d03894d94de310f8ffc6de86786dd3e15a1541b18d4eb2846
        0x6b95a6e639822312298a47526bb77d9cd7bcf76244c991c8cd70075e2ee6e8b9a135c4a37e3c0768c7ca871c0ceb53d4),
      (u1, Point.affine 0x509527cfc0750eedc53147e6d5f78596c8a3b7360e0608e2fab0563a1670d58d8ae107c9f04bcf90e89489ace5650efd
        0x33337b13cb35e173fdea4cb9e8cce915d836ff57803dbbeb7998aa49d17df2ff09b67031773039d09fbd9305a1566bc4)] do
    unless mapToCurve u == some expected do
      throw (IO.userError "RFC 9380 J.2.1 empty-message SSWU point mismatch")

  let msg := "abc".toUTF8
  for size in [1,255] do
    let tag : ByteArray := ⟨Array.replicate size 0x61⟩
    let some (.affine _ _) := hashToCurve tag msg
      | throw (IO.userError s!"expected an affine point with a {size}-byte tag")
  for size in [0,256] do
    let tag : ByteArray := ⟨Array.replicate size 0x61⟩
    unless (hashToCurve tag msg).isNone do
      throw (IO.userError s!"expected refusal for a {size}-byte tag")
  checkReference
  IO.println "Verified eight independent compressed points, all five RFC 9380 J.2.1 P-384 points, the empty-message field elements and map outputs, and four tag boundaries."
