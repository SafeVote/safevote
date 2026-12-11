import SafeVote.Format2.Nonce

/-! Synthetic examples only. Failure messages never interpolate a seed, hash
    input, digest or scalar. All byte layouts below are independent of Cbor.encode. -/

open SafeVote.Format2 SafeVote.Format2.Nonce

private def bytes (start n : Nat) : ByteArray :=
  ⟨(Array.range n).map fun i => (start + i).toUInt8⟩

private def seed := bytes 0 32
private def ballot := bytes 32 32

-- The fixed input is "sv2/nonce", NUL, array(5), bstr(32), bstr(32), text(7),
-- then a CBOR uint and a text token. The table supplies those last two fields.
private def vector (ctx : Context) (use : Use) (column : Array UInt8) (tag : String)
    (intAnswer curveAnswer : Nat) : IO Unit := do
  let field := if tag.utf8ByteSize < 24 then
      (⟨#[(0x60 + tag.utf8ByteSize).toUInt8]⟩ : ByteArray)
    else ⟨#[0x78, tag.utf8ByteSize.toUInt8]⟩
  let raw := "sv2/nonce".toUTF8 ++ ⟨#[0, 0x85, 0x58, 32]⟩ ++ seed ++ ⟨#[0x58, 32]⟩ ++
    ballot ++ ⟨#[0x67]⟩ ++ "mayor-1".toUTF8 ++ ⟨column⟩ ++ field ++ tag.toUTF8
  unless input ctx use == raw do throw (IO.userError "nonce preimage")
  unless SafeVote.Cbor.isToken use.label do throw (IO.userError "invalid use token")
  let stored : SafeVote.Profile.Scalar256 := derive .int4096 ctx use
  unless stored.bytes == SafeVote.Profile.scalar intAnswer do
    throw (IO.userError "integer nonce bytes")
  for (s, answer) in [(Suite.int4096, intAnswer), (.p384, curveAnswer)] do
    let n := derive s ctx use
    unless n.val == answer do throw (IO.userError "nonce derivation")
    unless (prepare? s ctx use).map Scalar.val == some answer do
      throw (IO.userError "nonce changed by policy")

def main : IO Unit := do
  let some ctx := Context.ofBytes? seed ballot "mayor-1" | throw (IO.userError "bad fixture")
  -- Compare preimages directly, independently of any hash collision assumption.
  let uses := [Use.enc 0, .selU 0, .selC 0 0, .selV 0 0, .limU, .limC 0, .limV 0,
    .text 0 0, .text 0 1, .text 1 0, .selC 0 1, .selC 1 0, .selC 0 10, .selC 0 100]
  unless (uses.map (input ctx)).Nodup do throw (IO.userError "aliased nonce inputs")
  -- Python hashlib over the literal layouts above, read as a big-endian
  -- integer and reduced by the independent orders from draft §1.4.
  vector ctx (.enc 23) #[0x17] "enc"
    0xb81f594ce30dde0deb3dcc142df169c0eb54d68a8d0759f5d190735354a98dab
    0x944cf9ca7d644a16fae92c49545efd09a4fe168918cc2fe87cfda1481d82b0746bfe200b25c3ec1d9d26b34a4857e357
  vector ctx (.selU 24) #[0x18, 0x18] "sel-u"
    0x6815b0255873ca753fe13ce70900e7a460509d16cdb5fd39ce18ca12e61499cb
    0x57425596b8f9b2baf86e255e40dac7c46ee3c168ca53afec4795c06f1e8062c8143153d7bba4af531b70ca9df7dcb022
  vector ctx (.selC 255 0) #[0x18, 0xff] "sel-c:0"
    0xed74f8b98e1d22fd4066963ca3ac77bd806187c0afffb59fed6c2ccd23ed2a7c
    0x223464c2ffe510c58f1ffb74585be0fed48905d1004f14ca1d8293bf7eaa18c8a52f95d8dc68807119a027386d157d11
  vector ctx (.selV 256 17) #[0x19, 0x01, 0x00] "sel-v:17"
    0xdc63788621ad92988a8a07f94ce95475ae150f59fc529cdc4ee41f8d0fbf0f3a
    0x20c41490d60f652a57bca01823928303c361c4810a57f538d9915db3b301ab2f0969293a26d8d699888f1fa4a7ec9fcd
  vector ctx (.limU) #[0x00] "lim-u"
    0x0f19b84ba42d2a4b8678f11b2000831ea27fd5412a7e5e98599d4841c2ce3c15
    0xe6e10c379f3a1cf967da038f4d78ae9501dd79f2bbdbc560186ee6fbd79477399efa636c5ee2fc4612450317ac6bbb05
  vector ctx (.limC 12) #[0x00] "lim-c:12"
    0xf079eeb81e2204608fa9a74250edd98b0d8cc25eb5f36517eba56346f0e5caeb
    0xd6cefb7d0c5d2cb837e2a13fa6f5b524e6d1f09c29f8ab50f43e7a6a95d8fda16816346ba1bfdc0fcc70876429029181
  vector ctx (.limV 12) #[0x00] "lim-v:12"
    0x13bbac817f28a6458858a14c8e2956e26c4dfb5317096ef72f59019f1e73674e
    0x57619fcfc504033de7a62dc43276260d309efc6dbb496372cf44cbbe398a4f93e42defc0096f4f70b56d1abe77c9e881
  vector ctx (.text 3 10) #[0x03] "text:10"
    0x44d923c5bb2d0befa365b4bd1cc90bb8a9b2cd40a3b243ef5c9ab4cafe4e9609
    0xca1991698c1a15e697e829562455893cacb90c88cc93b896878e462a2b52b48a4b4e63b4b8ff930af17e36af508b5b11
  vector ctx (.selC 18446744073709551615 18446744073709551615) #[0x1b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff] "sel-c:18446744073709551615"
    0x2a54838bb753c1b4aa0e24f0946921c590ed30b93f274ad4de80d62529e15cb8
    0x7bb08a67873502887af525e72e58ce449f6ea6531d4cde95d01f88eacfaef7546f11fc19d0dd347c346ada19f29075bc

  for bad in [ByteArray.empty, bytes 0 31, bytes 0 33] do
    unless (Context.ofBytes? bad ballot "mayor-1").isNone &&
        (Context.ofBytes? seed bad "mayor-1").isNone do throw (IO.userError "wrong input length")
  for id in ["", "two words", "é", String.ofList (List.replicate 65 'a')] do
    unless (Context.ofBytes? seed ballot id).isNone do throw (IO.userError "invalid contest token")
  for spec in [{SuiteSpec.int4096 with hash := .of "sha512"},
      {SuiteSpec.p384 with id := .of "sv2-p521-sha512"}] do
    unless (Suite.ofSpec? spec).isNone do throw (IO.userError "unregistered descriptor")

  -- A single nonzero byte at either end or anywhere in between must
  -- survive the integer nonce policy, including leading zero padding.
  for i in [:32] do
    let raw := (⟨Array.replicate 32 0⟩ : ByteArray).set! i 1
    if h : raw.size = 32 then
      let n : Scalar .int4096 := SafeVote.Profile.Scalar256.fromDigest raw h
      let some kept := check (.enc 0) n | throw (IO.userError "nonzero nonce refused")
      unless SafeVote.Profile.Scalar256.bytes kept == raw do
        throw (IO.userError "nonce padding changed")
    else throw (IO.userError "bad nonce width")

  -- A nonzero digest equal to the order becomes zero before the policy runs.
  let reduced : Scalar .int4096 := SafeVote.Profile.Scalar256.fromDigest
    (SafeVote.Profile.scalar SafeVote.Profile.q) (SafeVote.Profile.fixed_size _ _)
  unless (check (.enc 0) reduced).isNone && (check (.selC 0 0) reduced).isSome do
    throw (IO.userError "reduced zero policy")

  for s in [Suite.int4096, .p384] do
    unless Suite.ofSpec? s.spec == some s do throw (IO.userError "suite selection")
    let zero := Scalar.ofNat s 0 s.order_pos
    for use in [Use.enc 0, .selU 0, .limU, .text 0 0] do
      unless (check use zero).isNone do throw (IO.userError "unsafe zero accepted")
    for use in [Use.selC 0 0, .selV 0 0, .limC 0, .limV 0] do
      unless (check use zero).map Scalar.val == some 0 do
        throw (IO.userError "simulated zero refused")
    let baseline := (derive s ctx (.selC 0 0)).val
    for use in [Use.enc 0, .selU 0, .selC 1 0, .selC 0 1, .selV 0 0, .limC 0, .text 0 0] do
      unless (derive s ctx use).val != baseline do throw (IO.userError "use or index ignored")
    for (a, b, id) in [(seed.set! 0 1, ballot, "mayor-1"), (seed, ballot.set! 0 0, "mayor-1"),
        (seed, ballot, "mayor-2")] do
      let some changed := Context.ofBytes? a b id | throw (IO.userError "bad mutation")
      unless (derive s changed (.selC 0 0)).val != baseline do throw (IO.userError "field ignored")
  IO.println "Draft nonce derivation passed for both registered suites"
