import SafeVote.Sig.SlhFields
import SafeVote.Sig.SlhHash
import SafeVote.Sig.SlhDigits

/-! FIPS 205 Algorithms 5 and 8. Each WOTS+ chain starts at the digit
encoded by the message or checksum. The ordered endpoints are hashed
together at the public-key address. -/
namespace SafeVote.Sig.SlhSpec
open SlhDsa (Params Bytes)

/-- Iterate the addressed leaf hash at indices i through i+s−1. -/
def chain (p : Params) (X : Bytes) (i s : Nat) (seed a : Bytes) : Bytes :=
  ((List.range' i s).foldl (fun (st : Bytes × Bytes) j =>
    let address := SetHashAddress st.1 j
    (address, leafHash p seed address st.2)) (a,X)).2

theorem chain_eq (p : Params) (X : Bytes) (i s : Nat) (seed a : Bytes) :
    SlhDsa.chain p X i s seed a (SlhDsa.F p seed) = chain p X i s seed a := by
  simp [SlhDsa.chain, chain, setHashAddress_eq, f_eq]

private def complementSum (p : Params) (M : Bytes) : Nat :=
  ((List.range p.len1).map (fun i => p.w-1-digit M p.lg_w i)).sum

private theorem sum_eq (p : Params) (M : Bytes) (xs : List Nat) (acc : Nat)
    (h : ∀ i ∈ xs, i < p.len1) :
    xs.foldl (fun n i => n + p.w - 1 - (digits M p.lg_w p.len1)[i]!) acc =
      acc + (xs.map (fun i => p.w-1-digit M p.lg_w i)).sum := by
  induction xs generalizing acc with
  | nil => simp
  | cons i xs ih =>
    have hi := h i (by simp)
    have lt : digit M p.lg_w i < p.w :=
      Nat.mod_lt _ (Nat.two_pow_pos _)
    simp only [List.foldl_cons, List.map_cons, List.sum_cons]
    rw [ih _ (fun j hj => h j (by simp [hj])),
      getElem!_pos _ i (by simpa [digits] using hi)]
    simp only [digits, Array.getElem_ofFn]
    omega

/-- Big-endian base-w digits followed by high-aligned checksum digits. -/
def wotsDigits (p : Params) (M : Bytes) : Array Nat :=
  let bits := p.len2*p.lg_w
  let checksum := complementSum p M * 2^((8 - bits % 8) % 8)
  digits M p.lg_w p.len1 ++ digits (octets checksum ((bits+7)/8)) p.lg_w p.len2

def wots (p : Params) (sig M seed a : Bytes) : Bytes :=
  let msg := wotsDigits p M
  let (last, endpoints) := (List.range p.len).foldl (fun (st : Bytes × Bytes) j =>
    let address := SetChainAddress st.1 j
    let x := sig.extract (j*p.n) ((j+1)*p.n)
    (address, st.2 ++ chain p x msg[j]! (p.w-1-msg[j]!) seed address)) (a, ByteArray.empty)
  rootsHash p seed (SetKeyPairAddress (SetTypeAndClear last 1) (GetKeyPairAddress last)) endpoints

theorem wots_eq (p : Params) (sig M seed a : Bytes) :
    SlhDsa.wots_pkFromSig p sig M seed a (SlhDsa.F p seed) = wots p sig M seed a := by
  have sum := sum_eq p M (List.range p.len1) 0 (fun _ => List.mem_range.mp)
  simp only [Nat.zero_add] at sum
  simp [SlhDsa.wots_pkFromSig, wots, wotsDigits, complementSum, SlhDsa.WOTS_PK,
    base_2b_eq, toByte_eq, t_eq, setKeyPairAddress_eq, setTypeAndClear_eq,
    getKeyPairAddress_eq, setChainAddress_eq, chain_eq, Nat.shiftLeft_eq, ← List.range_eq_range', sum]

end SafeVote.Sig.SlhSpec
