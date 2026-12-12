import SafeVote.Format2.ContestProof
import SafeVote.Format2.CombLimit
import SafeVote.Format2.AdmittedPart

/-! Synthetic draft §§3.3, 3.5, 6.4–6.5, sv2-int4096-sha256.
Seed 00 × 32, H_B 01 × 32, contest “city”, K = g^7, B = 2, L = 3,
marks [0, 1, 2]. Ordered by selection index, followed by the limit proof.

Computed independently using Python pow, hashlib and literal deterministic
CBOR layouts with p, q and g from examples/eg-context.json. Commitments were
calculated from the known discrete logs and checked again from the ciphertexts.
These are public test values. Never use these inputs to cast a ballot. -/

namespace ContestProofVectors

def partSize : Nat := 4004

def partDigest : String := "85a04cd02f812f06ea87084a578f8f80cebafeb3e370881711a6165744208d65"

def preimageSizes : List Nat := [4181, 4181, 4181, 5207]

-- SHA-256 of the complete domain-separated challenge input, including NUL.
def preimageDigests : List String := [
  "74d6c18c433605d9e6c2f323ced20925c41257a4d69225eff14e9ad82b0c582b",
  "a98dcbd04577ed1e302e79f6601d36f5223420f78f6f81a74b1b02d8865b121e",
  "10e2422a4c67c4591ec3be2a036b54f66085a387d807de5cf2ee73b45a1fccc2",
  "04ecd3f71666e217b97025d500a4ade0477f6e3bdc6555a859b82eda24fc64b3"]

def challenges : List Nat := [
  0x74d6c18c433605d9e6c2f323ced20925c41257a4d69225eff14e9ad82b0c582b,
  0xa98dcbd04577ed1e302e79f6601d36f5223420f78f6f81a74b1b02d8865b121e,
  0x10e2422a4c67c4591ec3be2a036b54f66085a387d807de5cf2ee73b45a1fccc2,
  0x04ecd3f71666e217b97025d500a4ade0477f6e3bdc6555a859b82eda24fc64b3]

def branches : List (List (Nat × Nat)) := [
  [
    (0xee43284a317af32395e66321d8a862d92730b160dc0e8229eba8bd657fd6d648,
     0x21a6e9a213a94ad453e5da06c455cf9cd32cdc61b5208c4729733f6ccc4ad44f),
    (0xedd79ca2941d147228ef46f785c65fbf79934e0c62578f44fc7490c5655f9f93,
     0x5d23ddac721eb7c96332a523b8dd052f125e45c1f10f06684ddab5cad9777245),
    (0x98bbfc9f7d9dfe4427ed490a7063468d234e5837982c148109314cad45d5e0d6,
     0x3e007e275ed1f92b0b333ce83708ea3deee9700ec7e7982246ae8b3366056af4)],
  [
    (0x4a74c46ff0666867c54b63def942003c2dbb1b219e5b4e18780858a1c7cadcd8,
     0xced6f420e7c6d65490c35d7d57dc931f4bd287e39531fc86fe36d9df07891e36),
    (0x02e71b357f9f2267d1c7a1ac15c0a04eb67e3dc4d7fca27c17d7792abb6d1e14,
     0x54e67467025c7de28f5d19deca58fb525f4e40740421b6a7932c50cd940bad31),
    (0x5c31ec2ad572624e991b746b511a966a3dfac81119179112bb3b310c03231732,
     0x91ca194f73a3465cffa51b496b1a0653cdd26a2aae0a3c35972b178933c5756d)],
  [
    (0x139944cecb3ae99a086030dd3a2f512e48bad32b6a8db22b65bf0e28e99e0604,
     0xe0d35e4deb52e027524f80f03f69d355f251060be3f78de7dff044fdfa5d4337),
    (0xf3a917cbb7ff2a1bff722fc2678b5b27e90a1bf33ee81b51d7636e1dfcf29042,
     0xa8103e7a5a3b19084addd26b43db76fba60ed63f2c293b8e27864e4a076457c7),
    (0x099fe58fc92db0a316f15d8a61b0a8a02ec0b4692e9210dfb5cbf76d738f35bf,
     0xc192b1ee6e452216448aa792cb9d920fe380a21a8bc60f62de37c0ea720c5735)],
  [
    (0x2b72f8ce83d6b18aee56df94435a5f3debf20acd941b0757c50cd441ab0fed27,
     0xaf873b9beb20b4686dfdbc55a5eae3808577402a0a76cf1c889fffebfdaec9f1),
    (0x9e33dd216f9449ace82c79041dbb82cd34dcddbaf40bcfc730220fe593a83ddd,
     0xfa2767de2443e60037add85280b6b7f7e08f797ba63b241c980bbfed8421c1ad),
    (0x9510756ad72e5158cb89f09d9362847cd4b1b7be03543077429b287e4421ad24,
     0x1461ee47e34b655e7e3f03e7af0a8c10b16c809d977eea0f7f0ac473bf15a360),
    (0xa635889c4bcd95871762dc9f0c2c475851fecdf550ea4e1221ee2234a2228b11,
     0x71d38994084390023db385f793683c87ec3c2127621aae02f8140e93ba8fc889)]]

-- Exact CBOR bytes of [contestId, columns, selection, [limit], []].
def partHex : String := String.join [
  "8564636974798382590200da3a32a5a60a6f77a8bb3948156ee2842dcc993013bc905f7ed0c66da96dd71590358929ff",
  "d05bf76dab0fd7e86e4e483c2b78f34117f755665a2d48ddb1995aad6b2c11c952cc3be6b1efaa004a53076f07699c4b",
  "947c294affaf033e62ae8d8e806556053542cbe3f80f353a7696ded7f8fcb74e38bcd3ee301cb3ffcca6cb6590d1df5a",
  "3c717c40d4c5cf3dfff0d76700b93ece4161a4c5ce429e8c48dccb6cbca05797c2d36ad8636efd0abce58d33db8aa57a",
  "85c01ddb8b89621259eb25a1ad4ef099c9c823a46f50180b5b8faecd34a0125337a476a6883796edc8fc690d374816ab",
  "7138f5462be739f8f4756037f7ac273b34c32ef3ff1d878fe0cb4d09bba68fe2003116639ba673d28ecaaf304d65e919",
  "e5d231097c302064647dfb04fe4540e1db8a8195306a2c3dcd78c67d892007b9951e4bad002185fb9a5d6d396912ead6",
  "34b6ab8ecd4bbdd55edee60a7bdf37398f2ffbfde9bb046c0cf612cb375d97233ccc46f10607d623b5bab12a1fbb42cb",
  "edad9c16773f71bdb76685c9c6199535f76d2a800a1e9660e3a93f388c5099f827f52bd66cce3c4d79296e5caa909ccf",
  "786978c0cb7db55c2bcad685f4981bb15aa39d1f38f47de6100130468b36e90331b92128be55ea790a985e68458dcc6c",
  "387c44d2420ec0dec53c4c94dae34d6d5e2e42fc5f0993c203cb71c35636133ec7589a7d4cf1e3cb76ae1a59020010e2",
  "f1d0167f9229cdbd8597ceb88f72d92066897bca7b09e880a54bc4f3ff4158d18681bbc1e1f88c4dd492147f57a93844",
  "b0224f214d7236142edf47b1871e3c846823e714a33eb70de9ec3ce89a8b74cc206771d1a27f44fe3431ddd21c5274a3",
  "083c93c0f53e813210cea215dcb9d6ea8cfea25d8b63320b57dae4a7a3073aad1d8c7d5b2b74e4ea29e21de012e55bfe",
  "c442e812bf4cd2018f7d2cfd54a7576d20b46c95f14d9733905f728fe07bd58c79bcb36d2b8f6e2cd1a1d7bd975706d0",
  "81d40dc46fb7e5ac3cb9cb0250ad4182310dcae2df2c51bae0decb59b169e813c0386474f38d78ce2f3e0c7f20cb4922",
  "b1b004a7ece3c53715b695bb4ba15c462d2d54ce8f844022d7370228346df48f4bbbbb21110c12959bae30f0d1e7b498",
  "f969435efa5307b9769ebfdaacc59a3b2ae1550b59ac411ff9b52601072d5469f7dabf2ab3bbbb4f839d5903c08fc701",
  "5debcd47be3c2e30f8e1b2002ace4c77273e881aa6e5808c956d66e29df56359e985ceef07178fab3979125b17c28060",
  "91b1bd032221bb9d8a4ec4b97bc0d127fb3736c2cb06f09cb4d292c600f063317d00c2d5a2de2fc2704b4d9cdd67dbbc",
  "e67133e5ef223369d1a71c17556e1d07485dd04dc55c228628238b373eb57028a9417baec488c07b85dc4272cc28ab92",
  "03d46845b58555a68d4aff954bdcc0c694f89f1b2df8b01d5d84a2fcb00d8259020030e05507d80791b344b3476e07f5",
  "4ccba4728e50f70e6ee085ba634fb426dd049e4c904752614f96cce063d7cf541d09da09779c19e1e43721625bcafb85",
  "a607f475fb2a22db076db84cb87210c1390b82c4b2c9cdb851a4b396df84bf7a282c2b05c80e10d6607069f1b0411691",
  "081b744fca6105f9ffa2a45402506fce3a093ccd40ae7b13dd55e22d18bcc8076bfff47c049342f2e450b52eef115837",
  "36f871e590e7f92842a08a8e12c9cfa860daf4d53598392bce5976efe89613e613dc1406bf90130953479ad765febe1f",
  "69131670d83d5324866cb3dc57b7bafb2be330c7175b37187664d41f59e95d2c7e7df3c0f41e6a388045cec4bb2639d1",
  "82a4cf6dd83c7bc65de311e759f12d469656608e30873ca8adf8fbad6bca0d58664011983515c593c927f865919439e8",
  "556e088ccad8bba9b6a89efb8ebdaab9d62554fa64a552eb5ed90a53a4101ae376a4328f2402a65c7366048a1e2afb95",
  "72da7874de6875d094388c0f2c7a658e506446f18464450b5ed1dcb8d17cfb19d8ed6ed8bc28db900da2c1cd9254b6e8",
  "e17d14e73118e6db133129cb5b6f106700f9868568eb9e235e9761fddf77bddc7e74df10a9fee15906fb355f476b77a8",
  "69e6b66c31afbf9bbf8febf28fba851711e59ba52f1a95afe1a9656b5b58c601515629803c7fbebcffc1b082de62418b",
  "ba283880ed14e84f038fe458df1d7a96c49a5902001007f5925e600c8d9354801563707a8f400621d3b2778efc4d8e14",
  "71b2ae2fbb60c2c0461b2c7d84d6645def2cf00a73371b0b9d06a70ef9a81b87c268dc77904796c584dd7b9a603f88a1",
  "1f5414985648ac0777fe6c4b39c389dceb2cd67d9dddfea9a8ef799bf981b23acb9cb3855b8b9f833bd4e102abed14eb",
  "a58f1bf32f8ed44a4139a6809101f9b334b7b78d35a28fb5100db49e42e2410b943b36a16000a715891dd18982d37764",
  "6537b3143bf74e19deced7c792a11366d1e94d7276916284ba41c3376b704dd2931c1348874773f079292800d002da5c",
  "c1c9cbc5fbb5c732a6698fcb91bb96a3401d6714ab04ec908701290a78dec60d0c8c283e5239b0a3724b2d317c77934e",
  "43671710f8900733db760da1452c31518add49e31ee304068a0c6c9b38af797cf93102bd18281ae0fc86bac0c353fe3a",
  "d38797251fd055e91585ca406faae900cf787acce2078b4784f8da761f02c23826a861aeccbfd63d05f3cc0bba0ee9f2",
  "2285ec45a2bd062716f6be78f6c5b95dc1fe9de145b16389b4ec2d33fc8613bdb64ad26714f21a770aafa598437789c4",
  "eca58963d7d6027482506881615abed9fceec32fddaa0246d2b4870b9499a6e46a289ec8dcaf08c59334c3c9d4223750",
  "32f16ab99e542948391363516b17328484f440d4f8b7f2c500108781f88fea245a3da27377a14f5637402d3b1cb169da",
  "e09299be7182590200de86eeecae79de11b2667b3e0c1ee0d9684cc87adcb06e397095dcdee66ce74e4c08875530341d",
  "b1f2cefc308f9731c04c26798a8dccd65fe0e9300ba531088866ca7d5500b3e8e941415f9ae80c141f96dda73cfd5253",
  "b17a9da087a9019e9ef35c9478c095b83439539bce93faed5ac2427a733f1cea93c503db4cdc9fb1a388cac451115e1c",
  "7e79865ad5e68e65ee5883c32fdb66a34d6c7c815b8169cf78af24730db95ac76e129411551aec4c7df0b09cd000dd2d",
  "fec9d736928013b20164a93bc5db54ffc0481e01df9289992fd31950c775cd8421dfc157d0f15a78a48414c5584c0094",
  "8d89d5cf71a0cb364873b43d4d9a49c0035f2a4c8630ab095bfb3a4e694fc191bba1c5aaa8a2b63fceb5aa97f5f7b8ed",
  "ea067a34ec443b73dd51bc26c736e6f9f8271f1b525856720b77a2cfd74d39df01dca1457d01d06690c3c2db424e694b",
  "c6c94fecb3c051a057c00dc4282a3225ae875ab4dd486e92d8027e2b11756e5e2cc5a2db6d28db156cd8d4731d6b1ffd",
  "8667ed85b4de00ccb7ac1e957410cb8bcf921528d9ce0f43c55ec871644f581b2173133334cea1859b1508cb6da5eacf",
  "6300eb8ead8c8d58c2f691d47cf6e5a630a687fee4d4a2ddba1aba6ff4823cca0f72efbfe1e18c11eb8378d499e6cafc",
  "9b67c8022be0f51cbb9d76fbfef9e73d916e0a4d741cb1bfb54e6c218d26a7d3efaf685f96dcfa420b590200cdf57de3",
  "e09e34db820d0771d87c747f0e25faa7cf84896c7664704abf6b1e568fea9046a940af4635c5af1aa4f0fce3068574a3",
  "fd523a180f2a05360e74435adf319813ec57395883dbb0151ac5adbc45b0bd212a3e7e7a1b6c27cd3462955ed8990f91",
  "4d9d634ed7b05c126ed57bcd6428634fd04786837ececfc4cfdde97bf159067743f8875f46dc6db186a66a3dccca2601",
  "0bd70fb9329e953ee17656cd5488cc15ae5625db5e130a61e1cbdcf49160a3258c0456d9791c0ac6bd6009864c0aab3a",
  "9c17552193550374d766d2a81963009aca31717af1d4d3883ce40f5e8ef616718d8a6948e8bca5190c003553a5c36c62",
  "f33cf48dc868438715b64eb6e75dbc09386c397a27c5b32278d7b69488c395dd5a039b7bb3846f930df1009b85cc5f2a",
  "f7afd26863b512cdc2d6fab6ca53f48973f7bc77b654f4e1c07623e5366bc460f54be1ddebc6060e6527e77c21d6f3d9",
  "7cb98ca162bbe547e3ed42edc2e60468276ddc92bcba52e1cfaac75c257b17c42fec002bedd1171550ee15e6758466c2",
  "a945f15125ecf85da6e269a806e655a03ea73db698e52fb9dd199adf01dda19a1fc2dd5b28a7678103828bc21108353a",
  "b1aa71659ee4f3eb6b6eddbcb1d54f5f110003003d060772a0d8ad0660d308cebdd2b9c99b5225d67f9b6a11f6b67c63",
  "6b2ec4a4e8a75a730cbc203452c7866ee6387b2e71bbd89c1c1a50768383825820ee43284a317af32395e66321d8a862",
  "d92730b160dc0e8229eba8bd657fd6d648582021a6e9a213a94ad453e5da06c455cf9cd32cdc61b5208c4729733f6ccc",
  "4ad44f825820edd79ca2941d147228ef46f785c65fbf79934e0c62578f44fc7490c5655f9f9358205d23ddac721eb7c9",
  "6332a523b8dd052f125e45c1f10f06684ddab5cad977724582582098bbfc9f7d9dfe4427ed490a7063468d234e583798",
  "2c148109314cad45d5e0d658203e007e275ed1f92b0b333ce83708ea3deee9700ec7e7982246ae8b3366056af4838258",
  "204a74c46ff0666867c54b63def942003c2dbb1b219e5b4e18780858a1c7cadcd85820ced6f420e7c6d65490c35d7d57",
  "dc931f4bd287e39531fc86fe36d9df07891e3682582002e71b357f9f2267d1c7a1ac15c0a04eb67e3dc4d7fca27c17d7",
  "792abb6d1e14582054e67467025c7de28f5d19deca58fb525f4e40740421b6a7932c50cd940bad318258205c31ec2ad5",
  "72624e991b746b511a966a3dfac81119179112bb3b310c03231732582091ca194f73a3465cffa51b496b1a0653cdd26a",
  "2aae0a3c35972b178933c5756d83825820139944cecb3ae99a086030dd3a2f512e48bad32b6a8db22b65bf0e28e99e06",
  "045820e0d35e4deb52e027524f80f03f69d355f251060be3f78de7dff044fdfa5d4337825820f3a917cbb7ff2a1bff72",
  "2fc2678b5b27e90a1bf33ee81b51d7636e1dfcf290425820a8103e7a5a3b19084addd26b43db76fba60ed63f2c293b8e",
  "27864e4a076457c7825820099fe58fc92db0a316f15d8a61b0a8a02ec0b4692e9210dfb5cbf76d738f35bf5820c192b1",
  "ee6e452216448aa792cb9d920fe380a21a8bc60f62de37c0ea720c573581848258202b72f8ce83d6b18aee56df94435a",
  "5f3debf20acd941b0757c50cd441ab0fed275820af873b9beb20b4686dfdbc55a5eae3808577402a0a76cf1c889fffeb",
  "fdaec9f18258209e33dd216f9449ace82c79041dbb82cd34dcddbaf40bcfc730220fe593a83ddd5820fa2767de2443e6",
  "0037add85280b6b7f7e08f797ba63b241c980bbfed8421c1ad8258209510756ad72e5158cb89f09d9362847cd4b1b7be",
  "03543077429b287e4421ad2458201461ee47e34b655e7e3f03e7af0a8c10b16c809d977eea0f7f0ac473bf15a3608258",
  "20a635889c4bcd95871762dc9f0c2c475851fecdf550ea4e1221ee2234a2228b11582071d38994084390023db385f793",
  "683c87ec3c2127621aae02f8140e93ba8fc88980"]

end ContestProofVectors

open SafeVote SafeVote.Format2 SafeVote.Format2.ContestProof SafeVote.Cbor SafeVote.Profile
open ContestProofVectors

private def city : ContestShape := ⟨.of "city", 3, 2, 3, false, 0⟩
private def caps : ContestRandomness.Budget := ⟨3, 33⟩
private def hb : Digest := ⟨⟨Array.replicate 32 1⟩, by decide⟩
private def seed : Nonce.Seed := ⟨zeros 32, by decide⟩
private def key := power g 7

private def expect (ok : Bool) (reason : String) : IO Unit := do
  unless ok do throw (IO.userError reason)

private def unwrap {α} : Check α → IO α
  | .ok a => pure a
  | .error e => throw (IO.userError e)

private def refused {α} (result : Check α) (reason : String) : IO Unit :=
  match result with
  | .ok _ => throw (IO.userError ("accepted instead of " ++ reason))
  | .error e => expect (e == reason) ("expected " ++ reason ++ ", got " ++ e)

-- Keep the original Nat prover as an independent arithmetic oracle. Matching
-- a verifier alone would allow a different, but valid, list of responses.
private def compareDraw {bound : Nat} (scope : Scope)
    (d : ContestRandomness.Draw .int4096 bound) : IO (List Response) := do
  let expected ← unwrap (int4096.limitProveWith scope.challenge key bound
    d.nonce.val d.mark d.witness.val d.sims)
  let actual ← unwrap (ContestProof.prove scope key d)
  expect (actual == expected) "range prover responses differ"
  return actual

-- The first two challenges add to 2^256. All three sum to 2q - 1, so
-- subtracting the simulated challenges also exercises modular borrow.
private def carryDraw (d : ContestRandomness.Draw .int4096 3) :
    ContestRandomness.Draw .int4096 3 :=
  let edge := Nonce.Scalar.ofNat .int4096 (q - 1) (by rw [Nonce.Suite.order, q_value]; decide)
  have pos : 0 < edge.val := by rw [Nonce.Scalar.ofNat_val, q_value]; decide
  let scalar := fun n => Nonce.Scalar.ofNat .int4096 (n % q) (Nat.mod_lt n q_pos)
  let pairs := [(edge, scalar 0), (scalar 190, edge), (scalar (q - 190), scalar (2^255))]
  -- The ignored candidate must leave the three carry cases in order.
  { d with
    nonce := edge, nonce_pos := pos
    witness := edge, positive := pos
    raw := pairs.take d.mark ++ (edge, edge) :: pairs.drop d.mark
    rawCount := by
      simp only [List.length_append, List.length_take, List.length_cons, List.length_drop]
      have : pairs.length = 3 := rfl
      omega }

private def compareProvers : IO Unit := do
  -- Exercise each possible honest branch in the three-way selection proofs
  -- and four-way aggregate proof, including the completely blank contest.
  let scope : Scope := ⟨hb, city.id, .limit⟩
  for marks in [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 2]] do
    let some plan := ContestRandomness.prepare .int4096 ⟨seed, hb, city.id⟩ city caps marks
      | throw (IO.userError "valid proof draws refused")
    expect (plan.columns.map (·.mark) == marks) "wrong selection branches"
    for (column, j) in plan.columns.zipIdx do
      let _ ← compareDraw ⟨hb, city.id, .selection j.toUInt64⟩ column
    let some total := plan.limit | throw (IO.userError "missing aggregate draw")
    expect (total.mark == marks.sum) "wrong aggregate branch"
    let proof ← compareDraw scope total
    let columns := plan.columns.map fun d => int4096.lifted key d.nonce.val d.mark
    expect (int4096.limitOKWith scope.challenge key (int4096.product columns)
      city.votesAllowed proof) "aggregate proof did not verify against columns"
    let _ ← compareDraw scope (carryDraw total)

private def checkTranscript (j : Nat) (ct : Cipher) (v : Value) : IO Unit := do
  let rs ← unwrap (readProof v)
  let purpose := if j == 3 then Purpose.limit else .selection j.toUInt64
  let scope : Scope := ⟨hb, city.id, purpose⟩
  let bound := if j == 3 then 3 else 2
  let commits := int4096.branchCommits key ct.a ct.b rs
  let raw := scope.input ct bound.toUInt64 commits
  expect (raw.size == preimageSizes[j]!) "transcript size"
  expect (Hash.Sha256.Hex.encode (sha raw) == preimageDigests[j]!) "commitment layout"
  expect (scope.challenge key ct bound commits == challenges[j]!) "challenge"
  expect (rs.map (fun r => (r.c, r.v)) == branches[j]!) "branch order or response"
  -- Exercise the portable branch builder on native CI as well as in Wasm.
  let check := SafeVote.Format2.PublicLimit.portable scope.challenge key ct bound
  expect (check rs) "portable range proof"
  expect (!check rs.reverse) "portable branch order"
  expect (!check (rs.drop 1)) "portable missing response"
  expect (!check (⟨q, 0⟩ :: rs.drop 1)) "portable invalid scalar"
  let table := SafeVote.Profile.PublicProof.Comb.keyTable
  let prepared := CombLimit.check scope.challenge key (table key) ct (table ct.a) (table ct.b) bound
  expect (prepared rs) "prepared range proof"
  expect (!prepared rs.reverse) "prepared branch order"
  expect (!prepared (rs.drop 1)) "prepared missing response"
  expect (!prepared (⟨q, 0⟩ :: rs.drop 1)) "prepared invalid scalar"

-- Exercise both compiled paths directly on every binding, shape, group
-- and transcript case. The universal equivalence proof is in ContestProof.
private def checkVerifier
    (check : ContestShape → ContestRandomness.Budget → Digest → Nat → Digest → Bytes → Check Unit)
    (raw : Bytes) : IO Unit := do
  unwrap (check city caps hb key (digest raw) raw)
  let .array [name, .array cols, .array proofs, .array [lim], text] ←
      unwrap (BallotPart.bind city (digest raw) raw) | throw (IO.userError "part layout")
  let changed : Digest := ⟨zeros 32, by decide⟩
  refused (check city caps changed key (digest raw) raw) "proof.selection"
  refused (check city caps hb (power g 8) (digest raw) raw) "proof.selection"
  refused (check city caps hb 1 (digest raw) raw) "suite.element"
  refused (check city caps hb key changed raw) "ballot.part"
  refused (check city ⟨3,32⟩ hb key (digest raw) raw) "limits.exceeded"
  refused (sealPart city caps hb key seed [1,1,2]) "invalid-preparation"
  refused (sealPart {city with textCiphertexts := 1} caps hb key seed [0,1,2]) "class.unsupported"
  -- Text has no range proof. Check it under the same part digest, with a
  -- separate nonce charge per chunk. Keep the existing mark proofs intact.
  let withText := {city with textCiphertexts := 2}
  let mixed := fun (chunks : List Value) =>
    Cbor.encode (.array [name, .array cols, .array proofs, .array [lim], .array [.array chunks]])
  let chunk := pair (point g) (point key)
  let packet := mixed [chunk, chunk]
  unwrap (check withText ⟨3,35⟩ hb key (digest packet) packet)
  refused (check withText ⟨3,34⟩ hb key (digest packet) packet) "limits.exceeded"
  refused (check withText ⟨3,35⟩ hb key (digest raw) packet) "ballot.part"
  for (chunks, reason) in [([chunk], "ballot.shape"), ([chunk,chunk,chunk], "ballot.shape"),
      ([chunk,pair (point 1) (point key)], "ballot.shape"),
      ([chunk,pair (point g) (point (p-1))], "suite.element"),
      ([chunk,pair (zeros 511) (point key)], "suite.element")] do
    let invalid := mixed chunks
    refused (check withText ⟨3,35⟩ hb key (digest invalid) invalid) reason
  -- Recompute each digest to reach the proof checks rather than a hash mismatch.
  let altered := fun (columns selections : List Value) (limits : List Value) (reason : String) => do
    let b := Cbor.encode (.array [name, .array columns, .array selections, .array limits, text])
    refused (check city caps hb key (digest b) b) reason
  altered cols.reverse proofs.reverse [lim] "proof.selection"
  altered cols proofs [] "ballot.shape"
  let .array ls := lim | throw (IO.userError "limit")
  altered cols proofs [.array ls.reverse] "proof.limit"
  let .array ps :: rest := proofs | throw (IO.userError "selection")
  altered cols (.array ps.reverse :: rest) [lim] "proof.selection"
  for bad in [scalar q, zeros 31, zeros 33] do
    altered cols (.array (pair bad (scalar 0) :: ps.drop 1) :: rest) [lim] "suite.element"
  altered cols proofs [.array (pair (scalar 0) (scalar q) :: ls.drop 1)] "suite.element"
  refused (check city caps hb (p - 1) (digest raw) raw) "suite.element"
  altered (pair (point g) (point (p - 1)) :: cols.drop 1) proofs [lim] "suite.element"
  for bad in [point p, point (p - 1), point 0, zeros 511, zeros 513] do
    altered (pair bad (point g) :: cols.drop 1) proofs [lim] "suite.element"
  altered (pair (point 1) (point g) :: cols.drop 1) proofs [lim] "ballot.shape"
  for shape in [{city with ranked := true, votesAllowed := 1}, {city with votesAllowed := 6}] do
    let part ← unwrap (sealPart shape caps hb key seed [2,2,2])
    unwrap (check shape caps hb key (digest part) part)
    refused (check city caps hb key (digest part) part) "ballot.shape"

-- Reuse is justified by successful verification of these exact bytes.
-- A requested shape is still checked, even when the coordinates are known.
private def checkReread (raw : Bytes) : IO Unit := do
  match ok : verify city caps hb key (digest raw) raw with
  | .error e => throw (IO.userError e)
  | .ok () =>
    have admitted : SumAggregate.Admitted raw := ⟨city, caps, hb, key, digest raw, ok⟩
    let cs ← unwrap (SumAggregate.read city raw)
    let quick ← unwrap (SumAggregate.reread city raw admitted)
    expect (cs == quick && cs.length == 3) "reread columns"
    have all : ∀ b ∈ [raw, raw], SumAggregate.Admitted b := by
      simp only [List.mem_cons, List.not_mem_nil, or_false, or_self]
      rintro b rfl
      exact admitted
    let full ← unwrap (SumAggregate.aggregate city [raw, raw])
    let reused ← unwrap (SumAggregate.aggregateAdmitted city [raw, raw] all)
    expect (full == reused) "aggregate"
    refused (SumAggregate.reread {city with textCiphertexts := 1} raw admitted) "ballot.shape"
    refused (SumAggregate.reread {city with columns := 4} raw admitted) "ballot.column-count"

def main : IO Unit := do
  compareProvers
  let raw ← unwrap (sealPart city caps hb key seed [0,1,2])
  expect (raw.size == partSize && Hash.Sha256.Hex.encode raw == partHex) "independent ballot bytes"
  expect (Hash.Sha256.Hex.encode (digest raw).val == partDigest) "part digest"
  -- Six outer nodes, three ciphertext pairs, three 3-branch proofs
  -- and one 4-branch aggregate proof. Payload bytes cost no extra nodes.
  let body ← unwrap (BallotPart.bind city (digest raw) raw)
  expect (nodes body == 58 && BallotPart.nodeBudget city == 90) "part node count"
  expect (withinNodes raw 58 1 0) "exact node budget"
  expect (!withinNodes raw 57 1 0) "one node short"
  checkVerifier verify raw
  checkVerifier verifyPortable raw
  checkReread raw
  let .array [_, .array cols, .array proofs, .array [lim], _] ←
      unwrap (BallotPart.bind city (digest raw) raw) | throw (IO.userError "part layout")
  let mut cs : Array Cipher := #[]
  for ((col, proof), j) in (cols.zip proofs).zipIdx do
    let .array [.bytes a, .bytes b] := col | throw (IO.userError "column")
    let ct : Cipher := ⟨num a, num b⟩
    cs := cs.push ct
    checkTranscript j ct proof
  checkTranscript 3 (int4096.product cs.toList) lim
  IO.println "Draft integer selection and limit transcripts matched independent bytes and refusals."
