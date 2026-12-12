import SafeVote.Sig
import SafeVote.Sig.SlhIndex
import SafeVote.Sig.Sha512Padding

/-! The pure SLH-DSA entry and digest split in FIPS 205, Algorithms 24 and 20.
The layout uses explicit byte offsets for the three SHA2 small-signature
parameter sets. Hash, FORS, address and hypertree operations are those in
the executable. -/
namespace SafeVote.Sig.SlhDsa

inductive Variant where
  | s128 | s192 | s256

def Variant.params : Variant → Params
  | .s128 => sha2_128s
  | .s192 => sha2_192s
  | .s256 => sha2_256s

structure Layout where
  block : Nat
  keyBytes : Nat
  sigBytes : Nat
  forsEnd : Nat
  digestBytes : Nat
  mdEnd : Nat
  treeEnd : Nat
  treeBits : Nat
  leafBits : Nat

/-- Byte positions are exclusive end offsets. The first signature block is R. -/
def Variant.layout : Variant → Layout
  | .s128 => ⟨16, 32, 7856, 2928, 30, 21, 28, 54, 9⟩
  | .s192 => ⟨24, 48, 16224, 6144, 39, 30, 37, 54, 9⟩
  | .s256 => ⟨32, 64, 29792, 10592, 47, 39, 46, 56, 8⟩

theorem layout_exact (v : Variant) :
    let p := v.params
    let l := v.layout
    p.n = l.block ∧ p.h = p.d * p.h' ∧ p.w = 16 ∧ p.len = 2*p.n + 3 ∧
    publicKeyLength p = l.keyBytes ∧ signatureLength p = l.sigBytes ∧
    l.forsEnd = p.n + p.k * (p.a+1) * p.n ∧
    l.sigBytes = l.forsEnd + p.d * (p.len + p.h') * p.n ∧
    l.mdEnd = mdLength p ∧ l.treeEnd = l.mdEnd + treeLength p ∧
    l.digestBytes = l.treeEnd + leafLength p ∧ l.digestBytes = p.m ∧
    l.treeBits = p.h - p.h' ∧ l.leafBits = p.h' := by
  cases v <;> decide

def formatted (ctx msg : Bytes) : Bytes :=
  ⟨#[0, ctx.size.toUInt8]⟩ ++ ctx ++ msg

private theorem one_byte (x : Nat) : toByte x 1 = ⟨#[x.toUInt8]⟩ := by
  simp [toByte, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size]
  have eq : UInt8.ofNat (x % 256) = UInt8.ofNat x := by
    apply UInt8.toNat_inj.mp
    simp
  rw [eq]
  rfl

/-- The shortest digest is 30 bytes, the longest 47. Each MGF1 call needs
    only counter 0 under its designated hash. -/
def challenge (v : Variant) (r seed root message : Bytes) : Bytes :=
  let hash := match v with
    | .s128 => SHA_256
    | .s192 | .s256 => SHA_512
  let inner := hash (r ++ seed ++ root ++ message)
  (hash (r ++ seed ++ inner ++ ⟨#[0,0,0,0]⟩)).extract 0 v.layout.digestBytes

theorem challenge_eq (v : Variant) (r seed root message : Bytes) :
    H_msg v.params r seed root message = challenge v r seed root message := by
  have single (f : Bytes → Bytes) (size width : Nat) (x : Bytes)
      (one : (size + width - 1) / width = 1) :
      MGF1 f width x size = (f (x ++ ⟨#[0,0,0,0]⟩)).extract 0 size := by
    have zero : toByte 0 4 = ⟨#[0,0,0,0]⟩ := by
      simp [toByte, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size]
      rfl
    simp [MGF1, one, zero, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size]
  cases v <;> simp only [H_msg, challenge, Variant.params, Variant.layout, sha2_128s, sha2_192s,
    sha2_256s, beq_self_eq_true, ↓reduceIte] <;> apply single <;> decide

theorem challenge_size (v : Variant) (r seed root message : Bytes) :
    (challenge v r seed root message).size = v.layout.digestBytes := by
  have sha256 (x : Bytes) : (SHA_256 x).size = 32 := (Hash.Sha256.sha256 x).size_eq
  cases v <;> simp [challenge, Variant.layout, ByteArray.size_extract, sha256, SHA_512,
    Sha512Padding.sha512_size]

private theorem digestWord (x : Bytes) (i j : Nat) (ord : i ≤ j) (limit : j ≤ x.size) :
    indexWord x i (j-i) = toInt (x.extract i j) (j-i) := by
  have eq : i+(j-i) = j := by omega
  rw [← toInt_extract_eq_indexWord x i (j-i) (by omega), eq]

/-- Algorithm 20 at the boundary with the FORS and hypertree routines.
    All slice endpoints come from the table above. -/
def RootsMatch (v : Variant) (pk signature digest : Bytes) : Prop :=
  let p := v.params
  let l := v.layout
  let seed := pk.extract 0 l.block
  let root := pk.extract l.block l.keyBytes
  let tree := indexWord digest l.mdEnd (l.treeEnd - l.mdEnd) % 2^l.treeBits
  let leaf := indexWord digest l.treeEnd (l.digestBytes - l.treeEnd) % 2^l.leafBits
  let address := setKeyPairAddress
    (setTypeAndClear (setTreeAddress (toByte 0 32) tree) FORS_TREE) leaf
  let forest := fors_pkFromSig p (signature.extract l.block l.forsEnd)
    (digest.extract 0 l.mdEnd) seed address
  ht_verify p forest (signature.extract l.forsEnd l.sigBytes) seed tree leaf root = true

def Accepted (v : Variant) (pk msg signature ctx : Bytes) : Prop :=
  let l := v.layout
  ctx.size ≤ 255 ∧ pk.size = l.keyBytes ∧ signature.size = l.sigBytes ∧
    RootsMatch v pk signature (challenge v (signature.extract 0 l.block)
      (pk.extract 0 l.block) (pk.extract l.block l.keyBytes) (formatted ctx msg))

private theorem inner (v : Variant) (pk message sig : Bytes) :
    slh_verify_internal v.params message sig pk = true ↔
    let l := v.layout
    pk.size = l.keyBytes ∧ sig.size = l.sigBytes ∧
      RootsMatch v pk sig (challenge v (sig.extract 0 l.block)
        (pk.extract 0 l.block) (pk.extract l.block l.keyBytes) message) := by
  have facts := layout_exact v
  dsimp only at facts ⊢
  obtain ⟨_, _, _, _, key, length, _⟩ := facts
  have order : v.layout.mdEnd ≤ v.layout.treeEnd ∧ v.layout.treeEnd ≤ v.layout.digestBytes := by
    cases v <;> decide
  have size := challenge_size v (sig.extract 0 v.layout.block)
    (pk.extract 0 v.layout.block) (pk.extract v.layout.block v.layout.keyBytes) message
  dsimp only [RootsMatch]
  rw [digestWord _ _ _ order.1 (by rw [size]; exact order.2),
      digestWord _ _ _ order.2 (by rw [size]; exact Nat.le_refl _), ← challenge_eq]
  by_cases hpk : pk.size = v.layout.keyBytes
  · by_cases hsig : sig.size = v.layout.sigBytes
    · simp [slh_verify_internal, key, length, hpk, hsig, withF]
      cases v <;> rfl
    · simp [slh_verify_internal, key, length, hpk, hsig]
  · simp [slh_verify_internal, key, hpk]

theorem dispatch_iff (v : Variant) (pk msg signature ctx : Bytes) :
    Sig.verify (.slhDsa v.params) pk msg signature ctx = true ↔
    Accepted v pk msg signature ctx := by
  by_cases bounded : ctx.size ≤ 255
  · simp only [Sig.verify, slh_verify, Nat.not_lt.mpr bounded, ↓reduceIte, inner, Accepted,
      bounded, true_and, one_byte, formatted]
    rfl
  · simp [Sig.verify, slh_verify, Accepted, bounded, Nat.lt_of_not_ge bounded]

theorem refuse_iff (v : Variant) (pk msg signature ctx : Bytes) :
    Sig.verify (.slhDsa v.params) pk msg signature ctx = false ↔
    ¬ Accepted v pk msg signature ctx := by
  rw [← dispatch_iff]
  simp

end SafeVote.Sig.SlhDsa
