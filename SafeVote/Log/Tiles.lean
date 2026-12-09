import SafeVote.Log.Merkle
import SafeVote.Log.Text

/-! # Tiles

The static layout of c2sp.org/tlog-tiles@v1.0.0: where a tile is served, which
hashes it holds, and how a root and both kinds of proof are recomputed from
tiles alone. The proofs follow the same recursion as the generators over a
list of leaves, with the hash of a range of leaves read from tiles. -/

namespace SafeVote.Log
open SafeVote.Profile (Bytes)

/-! ## Where a tile is served -/

private def threeDigits (n : Nat) : String :=
  let digits := toString n
  "".pushn '0' (3 - digits.length) ++ digits

private def indexGroups (n : Nat) : List Nat :=
  if n < 1000 then [n] else indexGroups (n / 1000) ++ [n % 1000]
termination_by n
decreasing_by omega

/-- A tile index as path elements of three digits, all but the last starting
    with `x`: 1234067 is `x001/x234/067`. -/
def indexPath (n : Nat) : String :=
  "/".intercalate
    (((indexGroups n).dropLast.map fun group => "x" ++ threeDigits group) ++
      [threeDigits (n % 1000)])

private def widthSuffix (width : Nat) : String :=
  if width == 256 then "" else ".p/" ++ toString width

/-- The path of a tile below the log's prefix: `tile/<L>/<N>`, with `.p/<W>`
    for a partial tile. A width of 256 is the full tile. -/
def tilePath (level index width : Nat) : Option String :=
  if level ≤ 63 && 1 ≤ width && width ≤ 256 then
    some ("tile/" ++ toString level ++ "/" ++ indexPath index ++ widthSuffix width)
  else none

/-- The path of an entry bundle below the log's prefix: `tile/entries/<N>`,
    with `.p/<W>` for a partial bundle. -/
def entriesPath (index width : Nat) : Option String :=
  if 1 ≤ width && width ≤ 256 then
    some ("tile/entries/" ++ indexPath index ++ widthSuffix width)
  else none

/-! ## What a tile holds -/

/-- The number of hashes of tile `index` at `level` in a tree of `size`
    entries: 256 for a full tile, fewer for the partial tile at the right edge,
    and none for a tile the tree does not have. There is no level above 63. -/
def tileWidth (size level index : Nat) : Nat :=
  if level ≤ 63 then min 256 (size / 256 ^ level - index * 256) else 0

/-- The level, index and width of every tile of a tree of `size` entries. A
    tree of fewer than `2 ^ 64` entries, as every checkpoint this verifier reads
    has, holds no tile above level 7. -/
def tilesOf (size : Nat) : List (Nat × Nat × Nat) :=
  (List.range 8).flatMap fun level =>
    (List.range ((size / 256 ^ level + 255) / 256)).map fun index =>
      (level, index, tileWidth size level index)

/-- The hash at `position` of `level`: the tree hash of the `256 ^ level` leaves
    from `position * 256 ^ level`. -/
def tileHash (hs : List Bytes) (level position : Nat) : Bytes :=
  root ((hs.drop (position * 256 ^ level)).take (256 ^ level))

/-- The hashes of tile `index` at `level` of the tree over these leaf hashes. -/
def tile (hs : List Bytes) (level index : Nat) : List Bytes :=
  (List.range (tileWidth hs.length level index)).map fun i =>
    tileHash hs level (index * 256 + i)

/-- The hashes in the bytes of a tile: between 1 and 256 hashes of 32 bytes. -/
def readTile (b : Bytes) : Option (List Bytes) :=
  if b.isEmpty || b.size % 32 != 0 || b.size > 8192 then none
  else some ((List.range (b.size / 32)).map fun i => b.extract (32 * i) (32 * i + 32))

/-- A tile that has been fetched: its level, its index and its hashes. -/
structure Tile where
  level : Nat
  index : Nat
  hashes : List Bytes

/-- The hash at `position` of `level`, from the first tile that holds it. -/
def hashAt (tiles : List Tile) (level position : Nat) : Option Bytes :=
  tiles.findSome? fun t =>
    if t.level == level && t.index == position / 256 then t.hashes[position % 256]? else none

/-! ## Roots and proofs from tiles -/

/-- The hash of the complete subtree of `2 ^ height` leaves at `index`, from the
    hashes one tile holds for it. -/
def subtreeHash (read : Nat → Nat → Option Bytes) (height index : Nat) : Option Bytes :=
  ((List.range (2 ^ (height % 8))).mapM fun i =>
    read (height / 8) (index * 2 ^ (height % 8) + i)).map root

/-- The tree hash of the `len` leaves from `start`, where `start` is a multiple
    of every power of two up to `len`, as it is for every range the RFC's
    recursion visits. -/
def rangeRoot (read : Nat → Nat → Option Bytes) (start len : Nat) : Option Bytes :=
  if _ : len = 0 then none
  else if _ : len = 2 ^ len.log2 then subtreeHash read len.log2 (start / len)
  else
    (rangeRoot read start (split len)).bind fun left =>
      (rangeRoot read (start + split len) (len - split len)).map (nodeHash left)
termination_by len
decreasing_by
  · exact split_lt (by
      rcases Nat.lt_or_ge len 2 with h | h
      · have : len = 1 := by omega
        subst this
        contradiction
      · exact h)
  · have := split_pos len
    omega

/-- The tree hash of the first `size` entries, from tiles. -/
def rootFromTiles (tiles : List Tile) (size : Nat) : Option Bytes :=
  if size = 0 then some emptyHash else rangeRoot (hashAt tiles) 0 size

/-- `PATH` over the `len` leaves from `start`, with the hash of each range read
    from tiles. -/
def inclusionFrom (read : Nat → Nat → Option Bytes) (i start len : Nat) : Option (List Bytes) :=
  if _ : len ≤ 1 then some []
  else if i < split len then
    (inclusionFrom read i start (split len)).bind fun path =>
      (rangeRoot read (start + split len) (len - split len)).map fun sibling => path ++ [sibling]
  else
    (inclusionFrom read (i - split len) (start + split len) (len - split len)).bind fun path =>
      (rangeRoot read start (split len)).map fun sibling => path ++ [sibling]
termination_by len
decreasing_by
  · exact split_lt (by omega)
  · have := split_pos len
    omega

/-- The inclusion proof for entry `index` of the first `size` entries, from tiles. -/
def inclusionFromTiles (tiles : List Tile) (index size : Nat) : Option (List Bytes) :=
  if index < size then inclusionFrom (hashAt tiles) index 0 size else none

/-- `SUBPROOF` over the `len` leaves from `start`, with the hash of each range
    read from tiles. -/
def subproofFrom (read : Nat → Nat → Option Bytes) (m : Nat) (b : Bool) (start len : Nat) :
    Option (List Bytes) :=
  if _ : len ≤ m ∨ m = 0 then
    if b then some [] else (rangeRoot read start len).map fun hash => [hash]
  else if m ≤ split len then
    (subproofFrom read m b start (split len)).bind fun proof =>
      (rangeRoot read (start + split len) (len - split len)).map fun sibling => proof ++ [sibling]
  else
    (subproofFrom read (m - split len) false (start + split len) (len - split len)).bind
      fun proof => (rangeRoot read start (split len)).map fun sibling => proof ++ [sibling]
termination_by len
decreasing_by
  · exact split_lt (by omega)
  · have := split_pos len
    omega

/-- The consistency proof from the first `m` entries to the first `n`, from tiles. -/
def consistencyFromTiles (tiles : List Tile) (m n : Nat) : Option (List Bytes) :=
  if m ≤ n then subproofFrom (hashAt tiles) m true 0 n else none

/-! ## Entry bundles -/

/-- The entries of a bundle: each is two bytes of length, most significant
    first, and that many bytes. A bundle holds between 1 and 256 entries and
    nothing else. -/
def readBundle (b : Bytes) : Option (List Bytes) :=
  let rec go : Nat → Nat → List Bytes → Option (List Bytes)
    | 0, _, _ => none
    | fuel + 1, offset, entries =>
      if offset == b.size then some entries.reverse
      else if offset + 2 > b.size then none
      else
        let stop := offset + 2 + (b[offset]!.toNat * 256 + b[offset + 1]!.toNat)
        if stop > b.size then none
        else go fuel stop (b.extract (offset + 2) stop :: entries)
  (go (b.size + 1) 0 []).filter fun entries => 1 ≤ entries.length && entries.length ≤ 256

/-- The bundle of these entries, if there are between 1 and 256 and none is
    longer than a log entry may be. -/
def bundle (entries : List Bytes) : Option Bytes :=
  if entries.isEmpty || entries.length > 256 || entries.any (·.size > maxEntryBytes) then none
  else some (entries.foldl (fun out entry => out ++ bigEndian 2 entry.size ++ entry) ByteArray.empty)

end SafeVote.Log
