import SafeVote.Reconcile.HiddenOr

/-! Common public types for the synthetic five-channel selection proof.
The three reference books and the seven possible input slots have fixed
sizes even when a channel has no returns. -/
namespace SafeVote.Reconcile.ChannelProof
open Profile

/-- A private cyclic origin hides the association between a vector position
and a channel slot. Bind it to the encrypted remote label in the pinned
catalogue before the separate close is issued. -/
def offsetLabel (amount : Nat) (labels : List Cipher) : List Cipher :=
  labels.modify 0 fun ct => {ct with b := mul ct.b (power g amount)}

def origins := 7

structure Catalogue where
  rotation : Nat
  key : Nat
  references : List (List Cipher)
  vectors : List (List Cipher)

structure Close where
  catalogue : Catalogue
  sources : List Cipher

structure Packet where
  closed : Close
  totals : List Cipher
  proof : List Hidden.Branch

def cipherBytes (xs : List Cipher) := join (xs.map Cipher.bytes)

def catalogueBytes (book : Catalogue) : Bytes :=
  word book.rotation ++ point book.key ++ cipherBytes book.references.flatten ++
    cipherBytes book.vectors.flatten

def closeBytes (c : Close) : Bytes :=
  catalogueBytes c.catalogue ++ cipherBytes c.sources

def rulesPin (book : Catalogue) : Bytes :=
  sha ("SafeVote/PRIV-05/v1/rules".toUTF8 ++ catalogueBytes book)

def closePin (c : Close) : Bytes :=
  sha ("SafeVote/PRIV-05/v1/close".toUTF8 ++ closeBytes c)

def context (c : Close) (totals : List Cipher) : Bytes :=
  "SafeVote/PRIV-05/v1/proof".toUTF8 ++ closePin c ++ cipherBytes totals

end SafeVote.Reconcile.ChannelProof
