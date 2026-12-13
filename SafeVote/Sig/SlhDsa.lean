import SafeVote.Sig.Sha256Prefix
import SafeVote.Sig.Sha512

/-!
# SLH-DSA signature verification, SHA-2 parameter sets with small signatures

FIPS 205 (August 2024): `slh_verify` in pure mode with a context string, for the parameter
sets SLH-DSA-SHA2-128s, SLH-DSA-SHA2-192s and SLH-DSA-SHA2-256s. Functions carry the names and
algorithm numbers of the standard, with `PKseed` and `PKroot` for its `PK.seed` and `PK.root`.
See SlhVerdict.lean for the byte-level acceptance and refusal theorems.
-/

namespace SafeVote.Sig.SlhDsa

abbrev Bytes := ByteArray

/-- §11, Table 2: the name of a parameter set and its values. `h'` is the standard's `h′`. -/
structure Params where
  name : String
  n : Nat
  h : Nat
  d : Nat
  h' : Nat
  a : Nat
  k : Nat
  lg_w : Nat
  m : Nat

/-- §11, Table 2: SLH-DSA-SHA2-128s, security category 1. -/
def sha2_128s : Params :=
  { name := "slh-dsa-sha2-128s",
    n := 16, h := 63, d := 7, h' := 9, a := 12, k := 14, lg_w := 4, m := 30 }

/-- §11, Table 2: SLH-DSA-SHA2-192s, security category 3. -/
def sha2_192s : Params :=
  { name := "slh-dsa-sha2-192s",
    n := 24, h := 63, d := 7, h' := 9, a := 14, k := 17, lg_w := 4, m := 39 }

/-- §11, Table 2: SLH-DSA-SHA2-256s, security category 5. -/
def sha2_256s : Params :=
  { name := "slh-dsa-sha2-256s",
    n := 32, h := 64, d := 8, h' := 8, a := 14, k := 22, lg_w := 4, m := 47 }

/-- §5, equations (5.1) to (5.4). -/
def Params.w (p : Params) : Nat := 2 ^ p.lg_w
def Params.len1 (p : Params) : Nat := (8 * p.n + p.lg_w - 1) / p.lg_w
def Params.len2 (p : Params) : Nat := Nat.log2 (p.len1 * (p.w - 1)) / p.lg_w + 1
def Params.len (p : Params) : Nat := p.len1 + p.len2

-- §5: "When lg_w = 4, w = 16, len1 = 2n, len2 = 3, and len = 2n + 3."
#guard [sha2_128s, sha2_192s, sha2_256s].all fun p =>
  p.w == 16 && p.len1 == 2 * p.n && p.len2 == 3 && p.len == 2 * p.n + 3 && p.h == p.d * p.h'

/-- Algorithm 2. -/
def toInt (X : Bytes) (n : Nat) : Nat := Id.run do
  let mut total := 0
  for i in [0:n] do
    total := 256 * total + X[i]!.toNat
  return total

/-- Algorithm 3. -/
def toByte (x n : Nat) : Bytes := Id.run do
  let mut total := x
  let mut S : Bytes := ⟨Array.replicate n 0⟩
  for i in [0:n] do
    S := S.set! (n - 1 - i) (total % 256).toUInt8
    total := total >>> 8
  return S

/-- Algorithm 4. `input` is the standard's `in`. The `while bits < b` of line 5 adds 8 to
    `bits` each time, so it runs at most ⌈b/8⌉ times and is written as a `for`. -/
def base_2b (X : Bytes) (b out_len : Nat) : Array Nat := Id.run do
  let mut input := 0
  let mut bits := 0
  let mut total := 0
  let mut baseb := Array.emptyWithCapacity out_len
  for _ in [0:out_len] do
    for _ in [0:(b + 7) / 8] do
      if bits < b then
        total := (total <<< 8) + X[input]!.toNat
        input := input + 1
        bits := bits + 8
    bits := bits - b
    baseb := baseb.push ((total >>> bits) % 2 ^ b)
  return baseb

/-- §4.2: an address, 32 bytes. -/
abbrev Address := ByteArray

/-- §4.2: the types of address that verification uses. -/
def WOTS_HASH : Nat := 0
def WOTS_PK : Nat := 1
def TREE : Nat := 2
def FORS_TREE : Nat := 3
def FORS_ROOTS : Nat := 4

/-- §4.3, Table 1: the member functions for addresses. -/
def setLayerAddress (ADRS : Address) (l : Nat) : Address := toByte l 4 ++ ADRS.extract 4 32
def setTreeAddress (ADRS : Address) (t : Nat) : Address :=
  ADRS.extract 0 4 ++ toByte t 12 ++ ADRS.extract 16 32
def setTypeAndClear (ADRS : Address) (Y : Nat) : Address :=
  ADRS.extract 0 16 ++ toByte Y 4 ++ toByte 0 12
def setKeyPairAddress (ADRS : Address) (i : Nat) : Address :=
  ADRS.extract 0 20 ++ toByte i 4 ++ ADRS.extract 24 32
def setChainAddress (ADRS : Address) (i : Nat) : Address :=
  ADRS.extract 0 24 ++ toByte i 4 ++ ADRS.extract 28 32
def setTreeHeight (ADRS : Address) (i : Nat) : Address :=
  ADRS.extract 0 24 ++ toByte i 4 ++ ADRS.extract 28 32
def setHashAddress (ADRS : Address) (i : Nat) : Address := ADRS.extract 0 28 ++ toByte i 4
def setTreeIndex (ADRS : Address) (i : Nat) : Address := ADRS.extract 0 28 ++ toByte i 4
def getKeyPairAddress (ADRS : Address) : Nat := toInt (ADRS.extract 20 24) 4
def getTreeIndex (ADRS : Address) : Nat := toInt (ADRS.extract 28 32) 4

/-- §11.2: the compressed address `ADRSᶜ`, 22 bytes. -/
def compressed (ADRS : Address) : Bytes :=
  ADRS.extract 3 4 ++ ADRS.extract 8 16 ++ ADRS.extract 19 20 ++ ADRS.extract 20 32

def SHA_256 (M : Bytes) : Bytes := (Hash.Sha256.sha256 M).bytes
def SHA_512 (M : Bytes) : Bytes := Sha512.sha512 M

/-- RFC 8017 Appendix B.2.1: MGF1 with the hash function `Hash`, whose output has `hLen`
    bytes. `I2OSP(counter, 4)` is `toByte counter 4`. -/
def MGF1 (Hash : Bytes → Bytes) (hLen : Nat) (mgfSeed : Bytes) (maskLen : Nat) : Bytes := Id.run do
  let mut T := ByteArray.empty
  for counter in [0:(maskLen + hLen - 1) / hLen] do
    T := T ++ Hash (mgfSeed ++ toByte counter 4)
  return T.extract 0 maskLen

/-!
§11: the functions "shall be instantiated as specified in Section 11.2.1 if n = 16 and shall
be instantiated as specified in Section 11.2.2 if n = 24 or n = 32". `Trunc_n` keeps the first
`n` bytes.
-/

/-- §11.2.1 and §11.2.2: `H_msg`. -/
def H_msg (p : Params) (R PKseed PKroot M : Bytes) : Bytes :=
  if p.n == 16 then
    MGF1 SHA_256 32 (R ++ PKseed ++ SHA_256 (R ++ PKseed ++ PKroot ++ M)) p.m
  else
    MGF1 SHA_512 64 (R ++ PKseed ++ SHA_512 (R ++ PKseed ++ PKroot ++ M)) p.m

/-- §11.2.1 and §11.2.2: `F` is SHA-256 in every parameter set. -/
def F (p : Params) (PKseed : Bytes) (ADRS : Address) (M1 : Bytes) : Bytes :=
  (SHA_256 (PKseed ++ toByte 0 (64 - p.n) ++ compressed ADRS ++ M1)).extract 0 p.n

/-- Both the FORS leaves and every WOTS chain use the same public seed. -/
def withF (p : Params) (seed : Bytes) (check : (Address → Bytes → Bytes) → Bool) : Bool :=
  check (F p seed)

private def withPreparedF (p : Params) (seed : Bytes)
    (check : (Address → Bytes → Bytes) → Bool) : Bool :=
  let cached := Sha256Prefix.prepare (seed ++ toByte 0 (64 - p.n))
  check fun address payload =>
    (Sha256Prefix.finish cached (compressed address ++ payload)).extract 0 p.n

/-- Reusing the seed block preserves F for every address and payload passed by the verifier. -/
@[csimp] theorem withF_eq_withPreparedF : withF = withPreparedF := by
  funext p seed check
  unfold withF withPreparedF
  apply congrArg check
  funext address payload
  rw [Sha256Prefix.finish_prepare]
  simp only [F,SHA_256,ByteArray.append_assoc]

/-- §11.2.1 and §11.2.2: `H`. -/
def H (p : Params) (PKseed : Bytes) (ADRS : Address) (M2 : Bytes) : Bytes :=
  if p.n == 16 then
    (SHA_256 (PKseed ++ toByte 0 (64 - p.n) ++ compressed ADRS ++ M2)).extract 0 p.n
  else
    (SHA_512 (PKseed ++ toByte 0 (128 - p.n) ++ compressed ADRS ++ M2)).extract 0 p.n

/-- §11.2.1 and §11.2.2: `T_ℓ`. -/
def T (p : Params) (PKseed : Bytes) (ADRS : Address) (M : Bytes) : Bytes :=
  if p.n == 16 then
    (SHA_256 (PKseed ++ toByte 0 (64 - p.n) ++ compressed ADRS ++ M)).extract 0 p.n
  else
    (SHA_512 (PKseed ++ toByte 0 (128 - p.n) ++ compressed ADRS ++ M)).extract 0 p.n

/-- Algorithm 5. -/
def chain (p : Params) (X : Bytes) (i s : Nat) (PKseed : Bytes) (ADRS : Address)
    (leaf : Address → Bytes → Bytes := F p PKseed) : Bytes :=
  Id.run do
  let mut ADRS := ADRS
  let mut tmp := X
  for j in [i:i + s] do
    ADRS := setHashAddress ADRS j
    tmp := leaf ADRS tmp
  return tmp

/-- Algorithm 8. `sig[i]` is the `i`th string of `n` bytes in `sig` (§4.4). -/
def wots_pkFromSig (p : Params) (sig M PKseed : Bytes) (ADRS : Address)
    (leaf : Address → Bytes → Bytes := F p PKseed) : Bytes := Id.run do
  let (n, w, lg_w, len1, len2, len) := (p.n, p.w, p.lg_w, p.len1, p.len2, p.len)
  let mut ADRS := ADRS
  let mut csum := 0
  let mut msg := base_2b M lg_w len1
  for i in [0:len1] do
    csum := csum + w - 1 - msg[i]!
  csum := csum <<< ((8 - ((len2 * lg_w) % 8)) % 8)
  msg := msg ++ base_2b (toByte csum ((len2 * lg_w + 7) / 8)) lg_w len2
  let mut tmp := ByteArray.empty
  for i in [0:len] do
    ADRS := setChainAddress ADRS i
    tmp := tmp ++
      chain p (sig.extract (i * n) ((i + 1) * n)) msg[i]! (w - 1 - msg[i]!) PKseed ADRS leaf
  let mut wotspkADRS := ADRS
  wotspkADRS := setTypeAndClear wotspkADRS WOTS_PK
  wotspkADRS := setKeyPairAddress wotspkADRS (getKeyPairAddress ADRS)
  return T p PKseed wotspkADRS tmp

/-- Algorithm 11. `node` is the standard's `node[0]`. -/
def xmss_pkFromSig (p : Params) (idx : Nat) (SIG_XMSS M PKseed : Bytes) (ADRS : Address)
    (leaf : Address → Bytes → Bytes := F p PKseed) : Bytes := Id.run do
  let (n, h', len) := (p.n, p.h', p.len)
  let mut ADRS := ADRS
  ADRS := setTypeAndClear ADRS WOTS_HASH
  ADRS := setKeyPairAddress ADRS idx
  let sig := SIG_XMSS.extract 0 (len * n)
  let AUTH := SIG_XMSS.extract (len * n) ((len + h') * n)
  let mut node := wots_pkFromSig p sig M PKseed ADRS leaf
  ADRS := setTypeAndClear ADRS TREE
  ADRS := setTreeIndex ADRS idx
  for k in [0:h'] do
    ADRS := setTreeHeight ADRS (k + 1)
    if idx / 2 ^ k % 2 == 0 then
      ADRS := setTreeIndex ADRS (getTreeIndex ADRS / 2)
      node := H p PKseed ADRS (node ++ AUTH.extract (k * n) ((k + 1) * n))
    else
      ADRS := setTreeIndex ADRS ((getTreeIndex ADRS - 1) / 2)
      node := H p PKseed ADRS (AUTH.extract (k * n) ((k + 1) * n) ++ node)
  return node

/-- Algorithm 13. -/
def ht_verify (p : Params) (M SIG_HT PKseed : Bytes) (idx_tree idx_leaf : Nat) (PKroot : Bytes)
    (leaf : Address → Bytes → Bytes := F p PKseed) : Bool := Id.run do
  let (n, d, h', len) := (p.n, p.d, p.h', p.len)
  let mut idx_tree := idx_tree
  let mut idx_leaf := idx_leaf
  let mut ADRS : Address := toByte 0 32
  ADRS := setTreeAddress ADRS idx_tree
  let mut SIG_tmp := SIG_HT.extract 0 ((h' + len) * n)
  let mut node := xmss_pkFromSig p idx_leaf SIG_tmp M PKseed ADRS leaf
  for j in [1:d] do
    idx_leaf := idx_tree % 2 ^ h'
    idx_tree := idx_tree >>> h'
    ADRS := setLayerAddress ADRS j
    ADRS := setTreeAddress ADRS idx_tree
    SIG_tmp := SIG_HT.extract (j * (h' + len) * n) ((j + 1) * (h' + len) * n)
    node := xmss_pkFromSig p idx_leaf SIG_tmp node PKseed ADRS leaf
  return node == PKroot

/-- Algorithm 17. `node` is the standard's `node[0]`. -/
def fors_pkFromSig (p : Params) (SIG_FORS md PKseed : Bytes) (ADRS : Address)
    (leaf : Address → Bytes → Bytes := F p PKseed) : Bytes := Id.run do
  let (n, a, k) := (p.n, p.a, p.k)
  let mut ADRS := ADRS
  let indices := base_2b md a k
  let mut root := ByteArray.empty
  for i in [0:k] do
    let sk := SIG_FORS.extract (i * (a + 1) * n) ((i * (a + 1) + 1) * n)
    ADRS := setTreeHeight ADRS 0
    ADRS := setTreeIndex ADRS (i * 2 ^ a + indices[i]!)
    let mut node := leaf ADRS sk
    let auth := SIG_FORS.extract ((i * (a + 1) + 1) * n) ((i + 1) * (a + 1) * n)
    for j in [0:a] do
      ADRS := setTreeHeight ADRS (j + 1)
      if indices[i]! / 2 ^ j % 2 == 0 then
        ADRS := setTreeIndex ADRS (getTreeIndex ADRS / 2)
        node := H p PKseed ADRS (node ++ auth.extract (j * n) ((j + 1) * n))
      else
        ADRS := setTreeIndex ADRS ((getTreeIndex ADRS - 1) / 2)
        node := H p PKseed ADRS (auth.extract (j * n) ((j + 1) * n) ++ node)
    root := root ++ node
  let mut forspkADRS := ADRS
  forspkADRS := setTypeAndClear forspkADRS FORS_ROOTS
  forspkADRS := setKeyPairAddress forspkADRS (getKeyPairAddress ADRS)
  return T p PKseed forspkADRS root

/-- §11, Table 2: the length of a public key, `2n` bytes. -/
def publicKeyLength (p : Params) : Nat := 2 * p.n

/-- Algorithm 20, line 1: the length of a signature. -/
def signatureLength (p : Params) : Nat := (1 + p.k * (1 + p.a) + p.h + p.d * p.len) * p.n

/-- The lengths of the three parts of the digest in Algorithm 20, lines 9 to 11:
    ⌈k·a/8⌉, ⌈(h − h/d)/8⌉ and ⌈h/(8d)⌉. -/
def mdLength (p : Params) : Nat := (p.k * p.a + 7) / 8
def treeLength (p : Params) : Nat := (p.h - p.h / p.d + 7) / 8
def leafLength (p : Params) : Nat := (p.h + 8 * p.d - 1) / (8 * p.d)

-- §11, Table 2: the columns "pk bytes" and "sig bytes", and `m` as the digest that
-- Algorithm 20 cuts into its three parts.
#guard [(sha2_128s, 32, 7856), (sha2_192s, 48, 16224), (sha2_256s, 64, 29792)].all
  fun (p, pk, sig) => publicKeyLength p == pk && signatureLength p == sig &&
    mdLength p + treeLength p + leafLength p == p.m

/-- Algorithm 20, with the standard's line numbers. A public key that is not `2n` bytes long
    is refused first (§3.1, key checks). -/
def slh_verify_internal (p : Params) (M SIG PK : Bytes) : Bool := Id.run do
  let (n, h, d, a, k) := (p.n, p.h, p.d, p.a, p.k)
  unless PK.size == publicKeyLength p do return false
  let PKseed := PK.extract 0 n
  let PKroot := PK.extract n (2 * n)
  if SIG.size != signatureLength p then return false                              -- 1
  let mut ADRS : Address := toByte 0 32                                           -- 4
  let R := SIG.extract 0 n                                                        -- 5
  let SIG_FORS := SIG.extract n ((1 + k * (1 + a)) * n)                           -- 6
  let SIG_HT := SIG.extract ((1 + k * (1 + a)) * n) (signatureLength p)           -- 7
  let digest := H_msg p R PKseed PKroot M                                         -- 8
  let md := digest.extract 0 (mdLength p)                                         -- 9
  let tmp_idx_tree := digest.extract (mdLength p) (mdLength p + treeLength p)     -- 10
  let tmp_idx_leaf :=                                                             -- 11
    digest.extract (mdLength p + treeLength p) (mdLength p + treeLength p + leafLength p)
  let idx_tree := toInt tmp_idx_tree (treeLength p) % 2 ^ (h - h / d)             -- 12
  let idx_leaf := toInt tmp_idx_leaf (leafLength p) % 2 ^ (h / d)                 -- 13
  ADRS := setTreeAddress ADRS idx_tree                                            -- 14
  ADRS := setTypeAndClear ADRS FORS_TREE                                          -- 15
  ADRS := setKeyPairAddress ADRS idx_leaf                                         -- 16
  return withF p PKseed fun leaf =>
    let PK_FORS := fors_pkFromSig p SIG_FORS md PKseed ADRS leaf                  -- 17
    ht_verify p PK_FORS SIG_HT PKseed idx_tree idx_leaf PKroot leaf               -- 18

/-- Algorithm 24. A context string of more than 255 bytes is refused. -/
def slh_verify (p : Params) (M SIG ctx PK : Bytes) : Bool :=
  if ctx.size > 255 then false
  else slh_verify_internal p (toByte 0 1 ++ toByte ctx.size 1 ++ ctx ++ M) SIG PK

end SafeVote.Sig.SlhDsa
