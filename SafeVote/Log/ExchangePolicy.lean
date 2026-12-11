import SafeVote.Log.Policy

/-! Offline C2SP tlog-policy. Names and URLs are opaque octets. A group can
only use previously declared components, so one forward pass also evaluates
nested groups. Formatting normalizes comments, whitespace and thresholds. -/
namespace SafeVote.Log.Exchange
open SafeVote.Profile (Bytes)

inductive Declaration where
  | log (vkey : Bytes) (url : Option Bytes)
  | witness (alias vkey : Bytes) (url : Option Bytes)
  | group (alias : Bytes) (threshold : Nat) (members : List Bytes)
  | quorum (alias : Bytes)
  deriving BEq

private def words (b : Bytes) : List Bytes :=
  (splitBytes ⟨b.data.map fun c => if c == 9 then 32 else c⟩ 32).filter (!·.isEmpty)

private def threshold (s : Bytes) (n : Nat) : Option Nat := do
  if s == ascii "all" then return n
  if s == ascii "any" then return 1
  let digits := s.data.toList.dropWhile (· == 48)
  let k ← readDecimal ⟨digits.toArray⟩
  guard (0 < k && k ≤ n)
  return k

private def defined (ds : List Declaration) (name : Bytes) := ds.any fun
  | .witness n .. | .group n .. => n == name
  | _ => false

private def declaration (ds : List Declaration) (keys : List Bytes) (cmd : Bytes) (args : List Bytes) :
    Option (Declaration × Option Bytes) := do
  let fresh := fun n => n != ascii "none" && !defined ds n
  if cmd == ascii "group" then
    let alias :: k :: ms := args | none
    guard (!ms.isEmpty && fresh alias && distinct ms && ms.all (defined ds))
    guard (!ds.any fun | .group _ _ prev => prev.any ms.contains | _ => false)
    return (.group alias (← threshold k ms.length) ms, none)
  if cmd == ascii "quorum" then
    let [n] := args | none
    guard ((n == ascii "none" || defined ds n) && !ds.any fun | .quorum _ => true | _ => false)
    return (.quorum n, none)
  let (vk, url, d) ← if cmd == ascii "log" then do
    let v :: rest := args | none
    pure (v, rest, Declaration.log v)
  else do
    guard (cmd == ascii "witness")
    let alias :: v :: rest := args | none
    guard (fresh alias)
    pure (v, rest, Declaration.witness alias v)
  guard (url.length ≤ 1)
  let known := if cmd == ascii "log" then assigned.filter (fun t => t.id != ⟨#[4]⟩) else assigned.drop 1
  let (_, key) ← readVkey known vk
  -- A public key may not count twice, even under different vkey names.
  guard (!keys.contains key.material)
  return (d url.head?, some key.material)

def readPolicy (b : Bytes) : Option (List Declaration) := do
  guard (b.size ≤ 262144 && b.data.back? == some 10)
  guard (b.data.all fun c => c == 9 || c == 10 || (c ≥ 32 && c != 127))
  let mut ds := []
  let mut keys := []
  for row in splitBytes b 10 do
    if let cmd :: args := words row then
      if cmd[0]? != some 35 then
        guard (ds.length < 128)
        let (d, key) ← declaration ds keys cmd args
        ds := d :: ds
        if let some k := key then keys := k :: keys
  guard (ds.any fun | .quorum _ => true | _ => false)
  return ds.reverse

private def joined (xs : List Bytes) (c : UInt8) : Bytes :=
  match xs with
  | [] => .empty
  | x :: tail => tail.foldl (fun b v => b.push c ++ v) x

def printPolicy (ds : List Declaration) : Option Bytes := do
  let lines := ds.map fun d => joined (match d with
    | .log v url => [ascii "log", v] ++ url.toList
    | .witness n v url => [ascii "witness", n, v] ++ url.toList
    | .group n k ms => [ascii "group", n, decimal k] ++ ms
    | .quorum n => [ascii "quorum", n]) 32
  let out := (joined lines 10).push 10
  guard (readPolicy out == some ds)
  return out

private def signer (v : Bytes) : Option Signer := do
  let (name, k) ← readVkey assigned v
  return ⟨name, [k]⟩

/-- A missing key makes this signer incomplete. A present, invalid signature
invalidates the whole checkpoint, even when a different signer suffices. -/
def signed? (s : Signer) (n : Note) (c : Checkpoint) : Option Bool := do
  guard s.ok
  let mut complete := true
  for key in s.keys do
    match lineFor s.name key n.lines with
    | none => complete := false
    | some l => guard (lineOK s.name key c n.text l.signature)
  return complete

/-- Use at least one approved log key for this origin, refuse a failed known
signature, then evaluate the ordered group declarations on verified witnesses. -/
def verifyPolicy (policy note : Bytes) : Option Checkpoint := do
  let ds ← readPolicy policy
  let (n, c) ← readSigned note
  let logs := ds.filterMap fun | .log v _ => signer v | _ => none
  let active := logs.filter (·.name == c.origin)
  guard (c.size != 0 || c.root == emptyHash)
  guard ((← active.mapM (fun s => signed? s n c)).contains true)
  let mut passed := [ascii "none"]
  for d in ds do
    match d with
    | .witness alias v _ =>
      let s ← signer v
      if ← signed? s n c then passed := alias :: passed
    | .group alias k ms => if (ms.filter passed.contains).length ≥ k then passed := alias :: passed
    | .quorum alias => guard (passed.contains alias)
    | .log .. => pure ()
  return c

end SafeVote.Log.Exchange
