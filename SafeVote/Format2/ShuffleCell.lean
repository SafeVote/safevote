import SafeVote.Profile.Crypto

/-! Ciphertext coordinates shared by the shuffle generator and its opening proofs. -/
namespace SafeVote.Format2.ShuffleOpening
open Profile

abbrev Cell := Bytes × Bytes
abbrev Rows := List (List Cell)

def decode (cell : Cell) : Cipher := ⟨num cell.1, num cell.2⟩

def encode (ct : Cipher) : Cell := (point ct.a, point ct.b)

end SafeVote.Format2.ShuffleOpening
