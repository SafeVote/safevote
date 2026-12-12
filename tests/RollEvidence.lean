import SafeVote.Format2.RollRange
import SafeVote.Format2.RollHistory

/-! Python encoded these public test rows independently of Lean and used
    hashlib to build the RFC 6962 tree. The empty unit has no leaves, but
    contributes a range to the signed head. The last handle sorts before
    the second one, which is legal across a unit boundary. -/
namespace SafeVote.Format2.RollFixtures

def headHex : String := String.join [
  "8403582033bb608403470b71c57c43612bb1d0c7117e4fd911226d6aba929bc273abd6148383656e6f72746800028365",
  "656d70747902008365736f75746802015820555555555555555555555555555555555555555555555555555555555555",
  "5555"]

def headDigestHex : String := "8627a4766bb9e1cd5af2b93fa402efc42ad265c32f7cd6280267c19501713f66"

def rootHex : String := "33bb608403470b71c57c43612bb1d0c7117e4fd911226d6aba929bc273abd614"

def leaf0Hex : String := String.join [
  "86582001010101010101010101010101010101010101010101010101010101010101015820a1a1a1a1a1a1a1a1a1a1a1",
  "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a16477657374656e6f72746868616273656e746565582017a955f65b",
  "b5590f085b9591007be4ae67317755dbbebb0bb4693cf060add7cc"]

def leaf1Hex : String := String.join [
  "865820030303030303030303030303030303030303030303030303030303030303030358207abbd59bb85ba0eceeb467",
  "4c18cd59189e4530ac049d3042c8ba7bf776a2a5c56477657374656e6f72746868616273656e74656558208e5ed577bd",
  "2c214ea6416055898591e42312b63671495f9cbac57ba0a00c56d1"]

def leaf2Hex : String := String.join [
  "86582002020202020202020202020202020202020202020202020202020202020202025820a2a2a2a2a2a2a2a2a2a2a2",
  "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2647765737465736f75746868616273656e7465655820d439751164",
  "60555c195abeb6db4c2fd7e5d6b08ae5a857b793a2f664c4e44a08"]

def pathHex : List String := [
  "26ac5df8f65d69bf076ed96b6599f2c83c917148d7dc120c77af7e617b245499",
  "8267ce8e0ba64eef6d80be32f39d3ab9337d9de1e5e2718b3ae622a74ea44926"]

def credentialIdHex : String := "7abbd59bb85ba0eceeb4674c18cd59189e4530ac049d3042c8ba7bf776a2a5c5"

end SafeVote.Format2.RollFixtures

open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Format2.Roll
open SafeVote.Format2.RollFixtures

private def units : List Cbor.Token := [.of "north", .of "empty", .of "south"]

private def repeated (n : UInt8) : Digest :=
  ⟨⟨Array.replicate 32 n⟩, by change (Array.replicate 32 n).size = 32; simp⟩

private def unhex (s : String) : IO Bytes := do
  let some b := Hash.Sha256.Hex.decode? s | throw (IO.userError "bad vector")
  return b

private def unwrap {α} : Check α → IO α
  | .ok a => pure a
  | .error e => throw (IO.userError e)

private def refused {α} (result : Check α) (reason : String) : IO Unit :=
  match result with
  | .ok _ => throw (IO.userError ("accepted instead of " ++ reason))
  | .error e => unless e == reason do throw (IO.userError ("expected " ++ reason ++ ", got " ++ e))

private def checkRoll : IO Unit := do
  let head ← unhex headHex
  let pin := ContestProof.digest head
  let a ← unhex leaf0Hex
  let b ← unhex leaf1Hex
  let c ← unhex leaf2Hex
  let path : Path := ⟨head, b, 1, ← pathHex.mapM unhex⟩
  let all ← unwrap (audit units pin head [a,b,c])
  let m ← unwrap (checkPath units pin path)
  unless Hash.Sha256.Hex.encode pin.val == headDigestHex &&
      Hash.Sha256.Hex.encode all.head.root.val == rootHex &&
      Hash.Sha256.Hex.encode m.leaf.credentialId.val == credentialIdHex &&
      m.leaf.handle == repeated 3 do throw (IO.userError "wrong roll commitment")
  refused (checkPath units pin {path with index := 0}) "roll.root"
  refused (checkPath units pin {path with index := 2}) "roll.range"
  refused (checkPath units pin {path with index := 3}) "roll.range"
  for bad in [path.siblings.reverse, path.siblings.tail, path.siblings ++ [zeros 32],
      [zeros 31, zeros 32], List.replicate 65 (zeros 32)] do
    refused (checkPath units pin {path with siblings := bad}) "roll.root"
  refused (checkPath units pin {path with leafBody := a}) "roll.root"
  refused (audit units pin head [a,b]) "roll.root"
  refused (audit units pin head [a,b,c,c]) "roll.root"
  refused (audit units pin head [b,a,c]) "roll.order"
  refused (audit units pin head [a,a,c]) "roll.order"
  refused (audit units pin head [a,c,b]) "roll.range"
  let last ← unwrap (readLeaf c)
  let duplicate := {last with handle := repeated 1}
  refused (audit units pin head [a,b,duplicate.encode]) "roll.order"
  let altered := {last with regCommit := repeated 1}
  refused (audit units pin head [a,b,altered.encode]) "roll.root"
  -- A root authorizing malformed order must still fail the structural audit.
  let reordered := [b,a,c]
  let wrong := {all.head with root := ⟨Log.mth reordered, by
    rw [Log.mth]; apply Log.root_size; simp [Log.leafHash, Log.sha_size]⟩}
  refused (audit units (ContestProof.digest wrong.encode) wrong.encode reordered) "roll.order"
  IO.println "Locked roll matched the independent root, path and ranges and refused inconsistent rolls."

private def rangePacket (leaves hashes : List Bytes) : Bytes :=
  Cbor.encode (.array [.array (leaves.map Cbor.Value.bytes), .array (hashes.map Cbor.Value.bytes)])

/-- Seven leaves, with the middle unit covering indices 2,3,4. Independent
    Python CBOR and hashlib answers fix the head pin, root and both boundaries.
    No undisclosed leaf is supplied to the standalone reader. -/
private def checkUnitRange : IO Unit := do
  let root ← unhex "36a96b4d3852470aabf74e16792eeec30aa7560f4ecd75213860a8a025a77873"
  let some rootPin := (if h : root.size = 32 then some (⟨root,h⟩ : Digest) else none)
    | throw (IO.userError "invalid vector root")
  let names : List Cbor.Token := [.of "a", .of "b", .of "c"]
  let ranges : List Range := [⟨.of "a",0,2⟩, ⟨.of "b",2,3⟩, ⟨.of "c",5,2⟩]
  let head : Head := ⟨7, rootPin, ranges, repeated 0⟩
  let headBody := head.encode
  let pin := ContestProof.digest headBody
  unless Hash.Sha256.Hex.encode pin.val == "200fcc43cf9f94e040f2094e0c91b9c7b43356455c2179804bba3a7a4ef70179" do
    throw (IO.userError "wrong range head")
  let leaf := fun (i : UInt8) (unitId : Cbor.Token) =>
    (⟨repeated i, repeated (64+i), .of "s", unitId, .of "v", repeated (128+i)⟩ : Leaf).encode
  let b3 := leaf 3 (.of "b")
  let b4 := leaf 4 (.of "b")
  let b5 := leaf 5 (.of "b")
  let mid := [b3,b4,b5]
  let left ← unhex "a79b0845e402d3982731d7b3a1cf2b390b10fbd9abbb5e7a3fe30a4647018bb4"
  let h5 ← unhex "24577db7fc72c28c276b2083f480f168ce3cc4131996a2d425af526969af8b44"
  let h6 ← unhex "c4d86fd3002610595de63c2f3808c8a734dd64ac936f81022e3f3a7c402a2116"
  let borders := [left,h5,h6]
  let proof := rangePacket mid borders
  let read := UnitRange.verify names pin headBody (.of "b")
  let v ← unwrap (read proof)
  unless v.range.start == 2 && v.range.count == 3 && v.leaves.map Leaf.encode == mid do
    throw (IO.userError "wrong range projection")
  for wrong in [borders.reverse, [left,h6,h5], [left,h5], [left,h5,h6,h6], [zeros 32,h5,h6]] do
    refused (read (rangePacket mid wrong)) "roll.root"
  for wrong in [zeros 31, zeros 33] do
    refused (read (rangePacket mid [wrong,h5,h6])) "encoding.shape"
  refused (read (rangePacket [] (List.replicate 129 left))) "encoding.shape"
  refused (read (rangePacket mid.tail borders)) "roll.range"
  refused (read (rangePacket [b3,b4,b5,b5] borders)) "roll.range"
  refused (read (rangePacket [b3,b5,b4] borders)) "roll.order"
  refused (read (rangePacket [b3,b3,b5] borders)) "roll.order"
  refused (read (rangePacket [leaf 3 (.of "a"),b4,b5] borders)) "roll.range"
  refused (read (rangePacket [b3,b4,leaf 6 (.of "b")] borders)) "roll.root"
  refused (read (rangePacket [b3.push 0,b4,b5] borders)) "encoding.trailing"
  refused (read (proof.push 0)) "encoding.trailing"
  refused (read (zeros (headLimit+1))) "limits.exceeded"
  refused (UnitRange.verify names pin headBody (.of "absent") proof) "roll.range"
  refused (UnitRange.verify names (repeated 0) headBody (.of "b") proof) "row.body-digest"
  refused (UnitRange.verify names.reverse pin headBody (.of "b") proof) "roll.range"

  let smallHead ← unhex headHex
  let root3 ← unhex rootHex
  let empty := UnitRange.verify units (ContestProof.digest smallHead) smallHead (.of "empty")
  let zero ← unwrap (empty (rangePacket [] [root3]))
  unless zero.range.start == 2 && zero.leaves.isEmpty do throw (IO.userError "wrong empty range")
  for bad in [[], [zeros 32], [root3,root3]] do refused (empty (rangePacket [] bad)) "roll.root"
  refused (empty (rangePacket [b3] [root3])) "roll.range"
  let nullHead := ({head with size := 0, ranges := [⟨.of "b",0,0⟩]} : Head).encode
  refused (UnitRange.verify [.of "b"] (ContestProof.digest nullHead) nullHead (.of "b")
    (rangePacket [] [root])) "roll.order"

  let some twoRoot := (if h : left.size = 32 then some (⟨left,h⟩ : Digest) else none)
    | throw (IO.userError "invalid two-leaf root")
  let single := ({head with size := 2, root := twoRoot, ranges := [⟨.of "a",0,2⟩]} : Head).encode
  let both := [leaf 1 (.of "a"), leaf 2 (.of "a")]
  let all := UnitRange.verify [.of "a"] (ContestProof.digest single) single (.of "a")
  let _ ← unwrap (all (rangePacket both []))
  refused (all (rangePacket both [left])) "roll.root"
  unless (UnitRange.reconstruct (2^64) 0 [] [rootPin]).isNone do
    throw (IO.userError "out-of-range tree size")

/- A second, independently generated roll and signed ballot. Node signed
   Python's signing input with ephemeral keys. Only public data follows. -/
namespace SafeVote.Format2.RollSignedFixtures

def headHex : String := String.join [
  "840358201a161a5d2067d604e34ffb4179ea06abc4706b1ccf64ba64cb2a4c48e6fd54bf8383656e6f72746800028365",
  "656d70747902008365736f75746802015820555555555555555555555555555555555555555555555555555555555555",
  "5555"]

def headDigestHex : String := "eb777b047f57f5c50981f5c6849907dcd3f28cb6a8c18b854508d1c29aef7394"

def rootHex : String := "1a161a5d2067d604e34ffb4179ea06abc4706b1ccf64ba64cb2a4c48e6fd54bf"

def leaf0Hex : String := String.join [
  "86582001010101010101010101010101010101010101010101010101010101010101015820a1a1a1a1a1a1a1a1a1a1a1",
  "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a16477657374656e6f72746868616273656e746565582017a955f65b",
  "b5590f085b9591007be4ae67317755dbbebb0bb4693cf060add7cc"]

def leaf1Hex : String := String.join [
  "86582003030303030303030303030303030303030303030303030303030303030303035820628950ac60243fd5d24dd6",
  "269bab7f400e30ec55e1b9dafb31d3c20cdd275cff6477657374656e6f72746868616273656e74656558208e5ed577bd",
  "2c214ea6416055898591e42312b63671495f9cbac57ba0a00c56d1"]

def leaf2Hex : String := String.join [
  "86582002020202020202020202020202020202020202020202020202020202020202025820a2a2a2a2a2a2a2a2a2a2a2",
  "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2647765737465736f75746868616273656e7465655820d439751164",
  "60555c195abeb6db4c2fd7e5d6b08ae5a857b793a2f664c4e44a08"]

def pathHex : List String := [
  "26ac5df8f65d69bf076ed96b6599f2c83c917148d7dc120c77af7e617b245499",
  "8267ce8e0ba64eef6d80be32f39d3ab9337d9de1e5e2718b3ae622a74ea44926"]

def credentialIdHex : String := "628950ac60243fd5d24dd6269bab7f400e30ec55e1b9dafb31d3c20cdd275cff"

def electionHex : String := "889fab4edf7b7acc95c21867e9499d24cce0f53b4f0fb2b67660d112def9eaf4"

def signingInputHex : String := String.join [
  "7376322f696400845820889fab4edf7b7acc95c21867e9499d24cce0f53b4f0fb2b67660d112def9eaf46d62616c6c6f",
  "742d686561646572018682667075626c6963582003030303030303030303030303030303030303030303030303030303",
  "030303035820628950ac60243fd5d24dd6269bab7f400e30ec55e1b9dafb31d3c20cdd275cff00182a64776573748282",
  "64636974795820be2f8e1625a8b7cd91b5e8c33d7c51a57921c3dfcf11431de45d29120d959dd082647061726b5820cf",
  "5661e231f6293248efd000dd4473705768b0ff4b369ac80e2a51c295c7614f"]

def trackerHex : String := "24063be7274d2b027ef701e97b05a50e2f5e9836edb22f9864a73a828f828886"

def keyHex : String := String.join [
  "0b302326c724215e3e0582359650475134d477a5e1dbf7a53eaa75abb84e3bec5f23097405c81e3d5db8692e428a7f14",
  "665df3626431b904fd8f402b9a2ab4fa6f55aeb30013ce470bf2ab400857af78b003f236fc6420d2ed6163417d48638c",
  "bbd612616e1896d120f0f9f0b1a3755fafb84a9a1a6c63675f0bdb9689aef58e4a5ff93cc42dff035a3586bab6b45f43",
  "88447c6162fd2be6bd074d3ac0f0ce6489b2b63ece700d1d671ff209876e61bf4944d59b7c0aed8f39bb8cf732318e5a",
  "c9b68aa4ef734dd6065ee1a2fc782d2f1316eac3a388d13920536ad5c754215bc766dc86eb330eb520aff763c2525c41",
  "17be0c6c0a1e2d41e87eeccc3cc75a63f0813e167ed8029c421f1e01ca8d0654cc87f53a63aced103e1a1cddbe7cf6cb",
  "0d3e80a9928aa2c268dcb48db8196fab239d161d74263ffd85532628e4a17b16b27be787caee987964ccc15e0af65fab",
  "a8cb0efd5ddaa89a03bbf738af152f1d335970e656c05784c710a5d09988018e82cd21fac7b78ef39737f44090c7983a",
  "cdd9d118eb697a0f20a0ab3c78a2ee0c85955e4d911152eac694162ef85f52121323ad50fb7f17e52a016e5b9e9d3da1",
  "94ffcc7db3ffdccdb78577d84b6667acded1b2219716fc9f83a3466933fc5159e3bcb8556b7d40b45a3ad92a82063b90",
  "9b006d8f7f9ff61ab036d4329c52ba2e9de942ea6f85e9119df174fd4d4d825cfb92bdd852d7ae77d2d8c4e9907e2867",
  "b7f2a1d28c5e2296ce9cbaa991795b829d5632e2a463d07f8e155e6c9ea2d45cda16d138856b1c86303543baa66be493",
  "bfe05aa2d12253435c9150468f113cdd2f2adb8eb4f4a3df20b47adfaf4ef2af76e1442111c8e8c75271c4736955164b",
  "eeca536f3e63512b647246b65a818048cce918a2c214dfced7dd073ca866c25928ffada2dba36409feebb3ab2f856287",
  "bca331d962fc4f344bab68581d6810121065ed39db590ac475f3f5b461ac7f07a932331b7ba85dbb7ad5c3f4e378ce1a",
  "272da0977662996ad7218e3d7baba7262b5d9a57e4de71c5e25b02e97037ebbcb4aca1416dad8a3830ed9d4187086f20",
  "f947963741c0890302fdb39012191631f67d7a9466b386a901ac7b3bf4aaa7eb0c56329a9845c40b9eabee7e93638e8b",
  "0882bccd22f5a13265d6e54fed712d9fd1ff23dd6868b49e042d17b6df152724348e7bc931a82e3f2e1a243b15ca847f",
  "9dc04c0d6e4753e44bfd67e6bcbe992f390e9fcf6d9fa653e711cb24bf431fc2eed32b0a33585d337f31700f07c6a00d",
  "96be5c99f686cbc50918d31f721990966a8d70dcc6a67956d1693793d4cb058bd2a4a8179aaaec6086075e02bbb3760d",
  "4b1c637328bde4d253b764f0c2e72cc932492e9f0f66a3e11a1a34e6b0b1b423b2fa4422d921afeb96181a64ea2807ed",
  "49e61956fbc0fb9b3452812b091f2c0f9c6b458a511c6d6528411a350a437efab9d24443dc4fdffa2c444db6a16a5fd7",
  "75d3391e5a43212ecf521a65425fe9322200f1575e971859aee90668425436c369d560878d851cd927a8902c9a8103b2",
  "b5f8d774e4f7a40487d610e062dc2a5555f45b8eaefacfd5a2bfcd3a499e5fb54dfd45ceeea9f94f5e62f48ad5fc6a31",
  "9534b7bf1b3a1bbb679f68e51b6f157830fc1fe9afa8e4b09c740bb32b8d91234bb8b8bb5edf14804b9789d9dea29790",
  "0257b87106c36910c361b0ab6773f167848d35301307abde169c2cd5e94774aed984dd9b261e8c52b88aebcc96191181",
  "c503c8eec7bfcdbdb3321ac5472e78f05bc86f61f028925be709b772d6f66727ea93f5a281791f4047ae1f54bc15ac79",
  "67c3ce0a127acf37deec9cb858028e9fc08c8ebbf89f42b0378930f3554abe09501634fe66841496dccbbe0db891b7c5",
  "744924b5569c0ee202c7240a44733265c4e919d2e073852497e17bbad1cb85794aba18c77a5cc55ba535b46893267fe5",
  "07aa702ea0f80498589925e575c19460d476dfea9e5b635d3ab5000f194239383ff64974d5d5c9eec2fd06e275652e70",
  "8b84c7d132928e6ecbd3244f82552caa13f41346eb247d80980ea7207d53d360370f5aebe4390f83ad84258601d93476",
  "09f793415dd4c1606e6302de2f493d45a98ca9a12ba2934426d1febc2ecbcc095fc34932950a40e0410b39e8f814e8e5",
  "0d07d4083a3da94d131d743f9434fe4c5a78a7cf7dedc904f734fc91ba908fb29cb5d856681cfb989079717f2cfd0ee4",
  "887e895fccac632db5f069799f5bd0e17bdf3e6bc1d0ede2f3aa478e3bd26df742e11b4605a57ac77851e735a1bdddf9",
  "ff24cf57cfcad094d0cfb1da006667dbe433499607ba950b689e461fb7d1f58f1fcc2a050882a6068738d145a3836c83",
  "8cf2d548a732664ae3dad8bbf5ef67315b98a27de4c4cfa2feb7d68c57b8a86ea8b876fe6b1e680205c0df5a4d7cd6d3",
  "d4be27307c7f49fbbae426ec8e38799945ed6b5d2509ed1df559b6f2a7b8eaa8e600b842a01793c4c382bac79abdf324",
  "1827d9316c6222de66b50ed82e5aed45233044579bf21a935f05debf84e208a36f008341a21160899736e240434777d7",
  "75d902eeb05c83f769e334519534506cd8047824586e94eec1edd65152ed8862c99e5a08368325dffc3158f5c3591d55",
  "396c069d01efe474ae435b6b3c97417fd8757085732271bfb6cd0c2148d785d0f2612815ef8daa0ddd9bc80429ea7fce",
  "65e2add4c83f6a8f032919964cd0ac17f8711c5c641c1f9e11d819aa9d9228db04561cd3b4940adaac16b89e0c9b89e7",
  "f643918b927a392ec58109186c6873e7192e76a30583147a9114dbe5f37e6808d31e0a91973bf59b44ee8a2ad08d1e11",
  "81875e16381aeafc48c28e9c40ab03dd645c361706081de65557548e9caa516c8c"]

def signatureHex : String := String.join [
  "a6a884ac9b9d5d1609438f5c5b62f4c32ff81258a6c83f91cabfdb4b2640e802ff5ebd896c045b4c114750af7b4ced8c",
  "1786f6dff06fb2d9c4cf98c7696ece9d7fbc2b5350be3655fcac7bf8cad5e5123728a42ecec1f121c971d741a2284b76",
  "f1ac25fdf1af1dbc0f4ab15997ed5141cea1279562f5516988c68357d1c9f1a5148c8e26379dcd2ade436649b0582af2",
  "5959d001f58e7603b75a3a0894d5ccce1fd4757c0ea82e97a1bc468e685747f7aef3ba2cde961452bd38cc266fe5fd90",
  "3f6f77eb23c43689dec2a9a12507722aa58b4407aff6e1e2da0803cfb59d92abedb46f6f9cf0d9b6f49ec719912044f2",
  "8e8b01fb03a778bfd4291ab049792b20edbab58e1b7026ad19305b3965d5d3f6426f711d96c0dd6c7cab0440ab919e1b",
  "201affdf8d65ef78458d2cbb9175b30c29c8899af3f81010384902962d9a9227d239af607a81f7396229a31dd79d6d24",
  "bef47af2881840168b1b46fbe0d1cd9135e4f98f58f7675a24386f5332c7efe2ea06c02e1bf3e357d390ca219c91de75",
  "7159412d816076af53a2164553546990b0233285dace0be08fb8382ae7365dea513e9b8bc855fc71b161723c941215d6",
  "f630dcb163fff1e54320899e20d9e86ff0f59cd26c0afeb7adf56b146b0e5a1f6e8abc2058ba8f71b153b9d7496b7198",
  "404f49f7bd3f4fd6ee9987dde495548e71110402cadb95421addd0091f4b7d6bd12b0fa8282ded4285a3e44d9b285b3d",
  "79994bc95deff90c204619947663d9443a83cf923bd27b82aad2b0b2290c030d266e1bcdfcb23011371b9e010c08e1e3",
  "f9dd18420a2bc08c05d4697660afcb94e3e1df7a1819dbd8d4e26200f0a3e8805aa0941d789e8e2d00727011622adf45",
  "41b8c7f4fe2b59cd9777a83b11a9947502ef8739e6ba559e495db68c703e578fc31ffbcd08ed1c36c085124c300290f7",
  "1c6734cc20f6df1a2ca4319e6ceaa3586a286f1b9c0bd8fe42dc737380f17d528a26b4579f2495211cc5e0c588714528",
  "27991092ce78b3108df4ea4571e2c9e1c37d7f7a5977ddc094622d7eaa931058d896f85ff815768c8d78dbae52a1deda",
  "8c0b002dfa918499721a8d30cfa6c883ceca5f4eabe85ac526196e05c27dd66da386589cfae9f64f32bb7bf3b73219ce",
  "8ac5f05b9165d82990ee24aa1cc7a08c203722de9197220593bda03d0661dd73ee04f530fa32df50099f777827ede16c",
  "69a118c1745ac89958cd7b292ab5718eb00746bf24ce06780048973df5891560e1f17e9b662cd6951b739bc6063c3197",
  "1cbcf2b7354f653c4cebf007624c7db4c4c8fde03cad72f445708b2152254aa5ca8f193378f3065804dd1ad555ee435d",
  "dcef96e2b93b8e5964b17e93111bb72044944ebb8432a17bf9704d63001cbe4600f454aeab4cfd423d753f038e6b6e95",
  "983976fea1bdda40f2e7e1ad436c4ee0216e0ed2269ed4e9a19adecb5db9111e233148e5215c3abd8cbf8882be1edddf",
  "b83098d166597fccf5635608fdbe9396b35fd35b8b11362f01208101a04ff9db7d39fe8ffe4960779bfc233452544a79",
  "1867aa0e7dcb092320c0b15136db5eac4659287c632457d5279cbbc87815653eebcadaa5b8f10244089309170082d521",
  "02bce81fe2b062c317343836ac1bb7757df5ebae8201907dd94015cfc65afe71d4177e75d975b9cc9f0d9fad34f6caca",
  "74e62abd733f60672a4db761f8cbf23148aec21d852b410416272bfe1cf8e887e0720b2929da8bf5233ef03372c4df1c",
  "1156559a8c1308185753ab04756f52676b3d86c23cd2077d0c6b1f5586ceb163dd396d83e5bfc2d73e3a725d9124f3c0",
  "30876a05d87ec9c48417f6f7124f34288575773ba925ac96fc15f923fa49f8a0b141aa76153e7190cc5909d6fe83722e",
  "c86b5498ee590c40158bdbb4c1a0f4de57315ef1e1fbbc671ea63cc0d9b7250dbf060b9ec072bc9e82df82cbca3a0d5b",
  "c8742808bfb622b16e630ffc85761179dae6c5144337abb0727c5834e81aebd800a8b7797dafe567e20d0045e9d65800",
  "2c9e7dfe6f1e56d1126bf52e841859e958ee2f415ef1869afa83c0283e2762cfdf87b005f7025fc10608a32fc0fbf67f",
  "b3f1ca72c2391fc76655b4cf7e9a699e107157837ba159ddf17e4b39b40d3df55a237f81299af561a21ee219e0ccf74b",
  "14242b08b4f24c108877b325d5411b26a984223f490431af0ab79167aec9942d92336df0254a92308f5b2a89a6dc2ebf",
  "5542f361ee957f4a9a3f050fe4bd22c1ef1453ab1b7c4e665be0da0babc0cbfd24f2f8e9d15f785097fa1cbe7cc0e812",
  "55dbbe314b7f4a60f036757587088343e51dcb3d8fe9d31d333fa276221c1052e31e87c18c0053f2a2971ff359ffc935",
  "1b2f79b7b34d99728c4ad4258cb86868abc0174f0afbb483aa9674836a141adc92bc847325f1bb99ed6b9555e452da39",
  "cf35b9b6b60cf3902b22cbb435113de9741b37d11fd68d0718573620963be52aa1738ffc080c1243477349d565dc7527",
  "1a207d0d41b13bc499b34c54de325c0f909677b973fb1d77dd36bd90247879e32c6e612dda5e915a33783538920a907b",
  "78807eacbfcd318daa942a209631a0555863e18f3890b1fcee5f11608b89eb7c779f54a0f4fcfafa3ecb42251cdde049",
  "8eabb38312c4c935731f0a5a5536a8c2cbd4cedac3960f24f322c7f0b8f89686faf90a03ac2792636cd88baba5991125",
  "352f42c68df29f43b92d223847a3ef5d64f65b63b2e20c757aa7465f11f3d79a4f7e143fbc913137fd68024be97663ac",
  "59e1c39eacd4353896c42f6727a76a62a1ca160d0822bb53851dda6880f1ee344138f349e102e59ec91f7259c346dd78",
  "9e9b7d674a24d178043bf5be5e95abeff484b8e05db67cb5f7ac541b2910c6824859e29bef8c9fdafc2450a3a32cd27a",
  "4bf5703520375beb68f12dfb68bb9bd9364b8862dbf96d6c78d1ce5e0ea54297aeda735ae5cb7a91ab30d0d6b8945abe",
  "a96aa410c6e325997249bc1a687ae73714be77c21639d6696d20100ceb5472b94fa0a8fc702d2f384fa241d5d699fa7e",
  "e8f90bdaac564b9931e3e616d62989b50566d6ad32dfd55c3114c9bd80072e432bb657f9e2100f76722abb8229827119",
  "d71a459590922b215a17b74d3327560bb90601f392a79fa06d460c498a3a139d5cf087b11d020f42041db57096211cac",
  "76271ee69b2e6a1c56bd7eb8333d897cc2b02ca8432f1cb1690503b1950b490541137f5af1cb55d4dae2edb7b371ddfa",
  "43eb9ee936d95f0e3c217a93afbe91710e59f0534715faec1bff7ce50d6a386407b86adb7d3a8682b27915e5c3f8c9f7",
  "0ca91f676d69bbfa740d36e748799b20e55d8906c541c848218a70d3d3154ef58f17e890f91d2d1f478b6a94c61cbbe1",
  "9d6a679213cda65f4bb43663ffa46ac2d36063a8d6435e81fdcc4828370c20266b376ac7d2a4e8a56ccc8f5f4d9b0b31",
  "d92c2f936fe4374dbf083ac29ce46a11134efac16e78cec01f3222952514b5abcbc828c6c36887c12c80319b9b08c9cc",
  "1ffc98f3777c92e49e0fa239a292d587278da8442b503326295c83d3ad2f19630ff88d22a1216c3514346f0fe0005008",
  "e98f6ddae4457fa64d39649bbc728d9e9342a034e2716911300ecb3643fcb6a6c72371c9e657bece93c058cd45a562e5",
  "cec52f0615ab6bd85aa07e0ec5d7fe537f3288b566aebff761970dccea43eeaf18c47afb7c2e1a9cf4c71097c499b482",
  "02b13a9676d58999e9a07c4fd458ce03ebf4a30a474e24b848cac5dc48429759e191560524448ccba30f84ea21677482",
  "361b93dd5dbcb9693c2671ad3183897f6257ba3b01bdf60429fed7c03c05dc18104460694ce2fccd2139a0c069c4b944",
  "1625154171be867d69f6831a6a645e02a74ffcb8d102d12249809bd0376c6252c6d33c52a1f2bcb439bffd349e65cea1",
  "002709d45f76eb145d3bc4871580f70b105745fb64492687a61b804b025394aac6f37e0979c2eeaefd7df61013b7dde3",
  "992191c024e602f80dd2b29bc8d0a6ff1402e32b8a9ddbcb950a4fd000aa3ab2871dce6bcfb1e1683880f0fa1b4957a1",
  "e1c7b61cdc53c56fb8bd69341d0806e27f03bfb2170f13ce5a15b05e5ffad08c60c31cbfa97dade089f3b9b6f37cdc2e",
  "ab88d2a2a3332c9c54f19e654d6cf1b033e249c75ec417906ebc44db3535bbc78b57a03075a858255bfaf422cc0a8a0f",
  "d32f3e8913b22e040adac6384d336c68734b379a92de6fd8aa093a2455e50b42700b3255a59e5617bea99a509feb683a",
  "0bddaae6c13d00686af6c7cbeab062aab5f27f609dad0b2231e01af6310c2c41d917553d8154c0cc3928ebf991b78704",
  "13f1d8a6ddb5b4f4564fa4556e2b63734e7b283129b7390f08a2a7fab41c632e5b9a3b47e78030c212483580e0f35704",
  "0fd5e09421d23d8e9e1bb6a05929a91c482d7fd7cf86921db9c31500441d26538b05bff5b3676460f9443808b0fc7615",
  "ed581e44bbaf991ed0d48f4f85c881e989ce233fcaeace7ed7feaee5ecece95cafe398013783df77267052634fbf93c5",
  "47700fb2157e8b1cdf7aae9ba087bd07fdb1fc06bc9a668569b1528dbbada5f0152344486173adb5e5fe52647fd5d819",
  "1f566785c0f4043572a4adecf0fc7eb0de15205a6894bebfc6f0000000000000000000000000000a0f161e212aed726c",
  "6bd787263ef1129d7ce4e957fbaaeebf0d39497a400d11eaf95bafb9b86a26d38c67d0ecbdf87ae73fb89be868858a7d",
  "98a4156c88151188ffd8adf9b77117fcbfce1689c64879a2c16433318ec4592f6ddcedfa81eb62c12146384029"]

end SafeVote.Format2.RollSignedFixtures

private def city : ContestShape := ⟨.of "city", 3, 2, 3, false, 0⟩
private def park : ContestShape := ⟨.of "park", 2, 1, 1, false, 0⟩
private def west : BallotStyle := ⟨.of "west", [city, park], by decide⟩
private def cap : ContestRandomness.Budget := ⟨5,50⟩

private def checkBallot : IO Unit := do
  let raw ← unhex RollSignedFixtures.headHex
  let pin := ContestProof.digest raw
  let a ← unhex RollSignedFixtures.leaf0Hex
  let b ← unhex RollSignedFixtures.leaf1Hex
  let c ← unhex RollSignedFixtures.leaf2Hex
  let path : Path := ⟨raw, b, 1, ← RollSignedFixtures.pathHex.mapM unhex⟩
  let audited ← unwrap (audit units pin raw [a,b,c])
  let keys ← unwrap (ElectionContext.Keys.read 3 (point (power g 7))
    ([10,13,16].map fun n => point (power g n)))
  let history : BallotContext.History :=
    ⟨repeated 0x11, pin, repeated 0x22, keys, [], by change 0 < 2^64; decide⟩
  let ctx : Context := ⟨history, units, west, 1, 42, 55, ⟨[.of "voter-hybrid"], []⟩, true⟩
  let r ← unwrap (resolve ctx path [])
  let s := r.request.snapshot
  let pub ← unhex RollSignedFixtures.keyHex
  let credential := Cbor.encode (.array [.text "voter-hybrid", .bytes pub, .array []])
  unless Hash.Sha256.Hex.encode pin.val == RollSignedFixtures.headDigestHex &&
      Hash.Sha256.Hex.encode audited.head.root.val == RollSignedFixtures.rootHex &&
      Hash.Sha256.Hex.encode s.election.val == RollSignedFixtures.electionHex &&
      Hash.Sha256.Hex.encode r.current.id.val == RollSignedFixtures.credentialIdHex do
    throw (IO.userError "bad locked context")
  let draft ← unwrap (DraftBallot.prepare s cap ⟨zeros 32, by decide⟩ [[0,1,2],[0,1]])
  unless Hash.Sha256.Hex.encode (DraftBallot.signingInput draft) == RollSignedFixtures.signingInputHex &&
      Hash.Sha256.Hex.encode (DraftBallot.tracker draft).val == RollSignedFixtures.trackerHex do
    throw (IO.userError "bad signed bytes")
  let h ← unwrap (DraftBallot.withSignature draft (← unhex RollSignedFixtures.signatureHex))
  let header := BallotHeader.codec.encode h
  let entry : LogEntry := ⟨.of "ballot-header", s.version, true, DraftBallot.tracker draft,
    ContestProof.digest header, h.publicFields⟩
  let e : SignedBallot.Evidence := ⟨credential, entry, header, draft.val.parts⟩
  let _ ← unwrap (verify ctx path [] cap e)
  refused (verify {ctx with style := {west with id := .of "east"}} path [] cap e) "ballot.style"
  refused (verify {ctx with history := {history with rollHeadDigest := repeated 0}} path [] cap e)
    "row.body-digest"
  let original ← unhex headHex
  let earlier := {ctx with history := {history with rollHeadDigest := ContestProof.digest original}}
  let oldPath : Path := ⟨original, ← unhex leaf1Hex, 1, ← pathHex.mapM unhex⟩
  let old ← unwrap (resolve earlier oldPath [])
  let change : Change := ⟨54, repeated 3, old.current.id, r.current.id, credential, .voidEarlier, false⟩
  let updated ← unwrap (resolve earlier oldPath [change])
  unless updated.current.id == r.current.id && updated.current.voidBefore == some 54 &&
      updated.request.snapshot.state == 0 do throw (IO.userError "bad credential change")
  -- Restoring the same key on a different roll never restores the election code.
  refused (verify earlier oldPath [change] cap e) "row.id"
  refused (resolve {earlier with allowVoid := false} oldPath [change]) "amend.effect"
  let kept ← unwrap (resolve {earlier with allowVoid := false} oldPath
    [{change with effect := .keepEarlier}])
  unless kept.current.voidBefore.isNone do throw (IO.userError "voided a kept ballot")
  for bad in [{change with handle := repeated 2}, {change with position := 55},
      {change with position := 56}, {change with oldId := r.current.id},
      {change with newBody := credential.push 0}] do
    refused (resolve earlier oldPath [bad]) "amend.credential"
  for pos in [54,53] do
    refused (resolve earlier oldPath [change, {change with oldId := r.current.id, position := pos}])
      "amend.credential"
  IO.println "Roll-bound signature and tracker matched. Substitution and amendment errors refused."

private def checkPlatformChange : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/webauthn-ballot.txt"
  let some key := Log.readBase64 lines[1]!.toUTF8 | throw (IO.userError "bad WebAuthn vector")
  let policy : SignedBallot.Policy := ⟨[.of "voter-hybrid", .of "webauthn-es256"], []⟩
  let body := WebAuthnPreview.credentialBytes WebAuthnPolicy.testRp key
  let id := ContestProof.digest body
  let change : Change := ⟨54, repeated 3, repeated 4, id, body, .keepEarlier, true⟩
  match ← unwrap (replacementKey policy change) with
  | .platform actual _ _ _ _ _ =>
    unless actual == key do throw (IO.userError "wrong WebAuthn key")
  | .hybrid .. => throw (IO.userError "wrong credential suite")
  let wrongRp := WebAuthnPreview.credentialBytes "another.example.test" key
  let badHybrid := Cbor.encode (.array [.text "voter-hybrid", .bytes key, .array []])
  for bad in [{change with oldId := id}, {change with effect := .voidEarlier},
      {change with deviceChange := false},
      {change with newBody := wrongRp, newId := ContestProof.digest wrongRp},
      {change with newBody := badHybrid, newId := ContestProof.digest badHybrid}] do
    refused (replacementKey policy bad) "amend.credential"
  refused (replacementKey ⟨[.of "voter-hybrid"], []⟩ change) "amend.credential"
  IO.println "Verified device-change replacement and refused wrong reason, effect, RP, suite and unchanged key."

def main : IO Unit := do
  checkRoll
  checkUnitRange
  IO.println "Standalone roll ranges reconstructed the independent root and refused misplaced leaves and borders."
  checkBallot
  checkPlatformChange
