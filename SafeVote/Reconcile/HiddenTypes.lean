import SafeVote.Reconcile.HiddenOr

/-! Public fields of the bounded private selection experiment. There are no
return identifiers, links, ranks, receipt times or per-row decisions here. -/
namespace SafeVote.Reconcile.Hidden
open Profile

structure Inventory where
  election : Bytes
  registryKey : Nat
  tallyKey : Nat
  assignment : Cipher
  rows : List (List Cipher)

structure Packet where
  inventory : Inventory
  total : List Cipher
  proof : List Branch

def inventoryBytes (inv : Inventory) : Bytes :=
  inv.election ++ point inv.registryKey ++ point inv.tallyKey ++ inv.assignment.bytes ++
    word inv.rows.length ++ join (inv.rows.map fun row => join (row.map Cipher.bytes))

/-- The profile fixes the two-person roll, windows, channel, column order,
selection rule and ordered schedule enumeration. A change requires a new domain. -/
def inventoryDigest (inv : Inventory) : Bytes :=
  sha ("SafeVote/PRIV-04/v1/two-voter-remote-close".toUTF8 ++ inventoryBytes inv)

def proofContext (inv : Inventory) (total : List Cipher) : Bytes :=
  "SafeVote/PRIV-04/v1/selected-columns".toUTF8 ++ inventoryDigest inv ++
    join (total.map Cipher.bytes)

end SafeVote.Reconcile.Hidden
