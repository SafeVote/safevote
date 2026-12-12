import SafeVote.Sig
import SafeVote.Sig.EdEncoding

/-! Byte-level characterization of the public pure Ed25519 dispatch.
    SHA-512, point decoding and the group operations below refer to the
    implemented operations; this is not an independent proof of their algebra. -/
namespace SafeVote.Sig.Ed25519

private def finishPoint (x y sign : Nat) : Option Point := do
  guard !(x == 0 && sign == 1)
  let a := if x % 2 != sign then p-x else x
  return ⟨a,y,1,a*y % p⟩

private theorem finish_fields {x y sign : Nat} {point : Point} (hx : x < p) (hs : sign < 2)
    (h : finishPoint x y sign = some point) :
    point.Y = y ∧ point.X.toNat < p ∧ point.X.toNat % 2 = sign := by
  have odd : p % 2 = 1 := by decide
  by_cases good : (!(x == 0 && sign == 1)) = true
  · have legal : x ≠ 0 ∨ sign ≠ 1 := by simpa using good
    simp only [finishPoint,guard,good,↓reduceIte] at h
    cases h
    change (y:Int) = y ∧ ((if x % 2 != sign then p-x else x : Nat) : Int).toNat < p ∧
      ((if x % 2 != sign then p-x else x : Nat) : Int).toNat % 2 = sign
    simp only [Int.toNat_natCast, true_and]
    split <;> rename_i parity <;> simp at parity <;> omega
  · simp only [finishPoint,guard,good] at h
    cases h

private theorem guarded {p : Prop} [Decidable p] {u : Unit} (h : (guard p : Option Unit) = some u) : p := by
  by_cases yes : p
  · exact yes
  · simp only [guard,yes,↓reduceIte] at h
    cases h

private theorem selectedRoot {a b : Bool} {x z y sign : Nat} {point : Point}
    (hx : x < p) (hz : z < p)
    (ok : (if a then finishPoint x y sign else if b then finishPoint z y sign else none) = some point) :
    ∃ r, r < p ∧ finishPoint r y sign = some point := by
  cases a <;> cases b <;> simp only [Bool.false_eq_true,↓reduceIte] at ok
  · contradiction
  · exact ⟨z,hz,ok⟩
  · exact ⟨x,hx,ok⟩
  · exact ⟨x,hx,ok⟩

private def runDecode (size value x z : Nat) (first second : Bool) : Option Point := do
  guard (size == 32)
  let sign := value >>> 255
  let y := value % 2^255
  guard (y < p)
  let r ← if first then some x else if second then some z else none
  finishPoint r y sign

private theorem runDecode_fields {size value x z : Nat} {first second : Bool} {point : Point}
    (limited : value < 256^size) (hx : x < p) (hz : z < p)
    (ok : runDecode size value x z first second = some point) :
    size = 32 ∧ point.Y.toNat < p ∧ point.X.toNat < p ∧
    point.Y.toNat = value % 2^255 ∧ point.X.toNat % 2 = value / 2^255 := by
  simp only [runDecode,Option.bind_eq_bind,Option.bind_eq_some_iff] at ok
  obtain ⟨_,sizeGuard,_,yGuard,root⟩ := ok
  have width : size = 32 := beq_iff_eq.mp (guarded sizeGuard)
  have field : value % 2^255 < p := guarded yGuard
  have cap : 256^32 = 2 * 2^255 := by decide
  rw [width,cap] at limited
  have hs : value >>> 255 < 2 := by
    rw [Nat.shiftRight_eq_div_pow]
    exact (Nat.div_lt_iff_lt_mul (by decide)).mpr limited
  simp only [Option.bind_some,Option.bind_none] at root
  obtain ⟨_,small,finished⟩ := selectedRoot (a := first) (b := second) (y := value % 2^255)
    (sign := value >>> 255) hx hz root
  obtain ⟨hy,hx,signEq⟩ := finish_fields small hs finished
  rw [hy,Int.toNat_natCast,signEq,Nat.shiftRight_eq_div_pow]
  exact ⟨width,field,hx,rfl,rfl⟩

/-- Recover the exact canonical sign and y coordinate from any successful
    point decoding. The top bit records the parity of the returned x. -/
theorem decode_fields {raw : Bytes} {point : Point} (ok : decode raw = some point) :
    raw.size = 32 ∧ point.Y.toNat < p ∧ point.X.toNat < p ∧
    point.Y.toNat = littleEndian raw.data.toList % 2^255 ∧
    point.X.toNat % 2 = littleEndian raw.data.toList / 2^255 := by
  let value := toInt raw
  let y := value % 2^255
  let u := (y*y+p-1) % p
  let v := (d*y*y+1) % p
  let x := u * v^3 * Nat.powMod (u * v^7) ((p-5)/8) p % p
  let z := x * Nat.powMod 2 ((p-1)/4) p % p
  have hp : 0 < p := by decide
  rw [← toInt_eq_littleEndian]
  exact runDecode_fields (first := v*x*x%p == u) (second := v*x*x%p == (p-u)%p)
    (x := x) (z := z) (toInt_lt raw) (Nat.mod_lt _ hp) (Nat.mod_lt _ hp) ok

/-- The same affine y and x parity identify one accepted wire string. -/
theorem decode_bytes_unique {a b : Bytes} {P Q : Point}
    (left : decode a = some P) (right : decode b = some Q)
    (hy : P.Y = Q.Y) (hx : P.X.toNat % 2 = Q.X.toNat % 2) : a = b := by
  obtain ⟨la,_,_,ya,xa⟩ := decode_fields left
  obtain ⟨lb,_,_,yb,xb⟩ := decode_fields right
  apply toInt_injective_of_size (la.trans lb.symm)
  rw [toInt_eq_littleEndian,toInt_eq_littleEndian]
  have lo := ya.symm.trans ((congrArg Int.toNat hy).trans yb)
  have hi := xa.symm.trans (hx.trans xb)
  calc
    _ = _ := (Nat.mod_add_div (littleEndian a.data.toList) (2^255)).symm
    _ = _ := by rw [lo,hi,Nat.mod_add_div]

/-- For pure Ed25519 the challenge hashes R's original encoding, then the
    exact public key and the message. The scalar in the right half is
    checked against L before evaluating the group equation. -/
theorem dispatch_iff {key msg signature ctx : Bytes} :
    Sig.verify .ed25519 key msg signature ctx = true ↔
    ctx.isEmpty = true ∧ key.size = 32 ∧
    ∃ (Rbytes Sbytes : Bytes) (A R : Point),
      signature = Rbytes ++ Sbytes ∧ Rbytes.size = 32 ∧ Sbytes.size = 32 ∧
      decode key = some A ∧ decode Rbytes = some R ∧
      smallOrder A = false ∧ smallOrder R = false ∧ littleEndian Sbytes.data.toList < L ∧
      point_equal (point_mul (littleEndian Sbytes.data.toList) B)
        (point_add R (point_mul (littleEndian (SHA512 (Rbytes ++ key ++ msg)).data.toList % L) A)) = true := by
  change (ctx.isEmpty && verify key msg signature) = true ↔ _
  rw [Bool.and_eq_true]
  apply and_congr_right
  intro _
  constructor
  · intro accepted
    obtain ⟨A,R,keyPoint,rPoint,ha,hr⟩ := verified_points accepted
    by_cases sizes : key.size = 32 ∧ signature.size = 64
    · let rb := signature.extract 0 32
      let sb := signature.extract 32 64
      have splitBytes : signature = rb ++ sb := by
        change signature = signature.extract 0 32 ++ signature.extract 32 64
        rw [← sizes.2]
        simpa only [ByteArray.extract_zero_size] using
          (ByteArray.extract_eq_extract_append_extract (a := signature) (i := 0) (k := signature.size)
            32 (by decide) (by omega))
      have rlen : rb.size = 32 := by simp [rb,ByteArray.size_extract,sizes.2]
      have slen : sb.size = 32 := by simp [sb,ByteArray.size_extract,sizes.2]
      refine ⟨sizes.1,rb,sb,A,R,splitBytes,rlen,slen,keyPoint,rPoint,ha,hr,?_⟩
      by_cases scalar : toInt sb < L
      · refine ⟨by simpa [toInt_eq_littleEndian] using scalar,?_⟩
        have scalarLE : littleEndian sb.data.toList < L := by simpa only [toInt_eq_littleEndian] using scalar
        simpa [verify,sizes.1,sizes.2,rPoint,keyPoint,ha,hr,←show sb = signature.extract 32 64 from rfl,
          scalarLE,rb,toInt_eq_littleEndian, Id.run,pure] using accepted
      · simp [verify,sizes.1,sizes.2,rPoint,←show sb = signature.extract 32 64 from rfl,scalar,Id.run,pure] at accepted
    · simp [verify,sizes,Id.run,pure] at accepted
  · rintro ⟨keySize,rb,sb,A,R,rfl,rlen,slen,keyPoint,rPoint,ha,hr,scalar,eq⟩
    have bytes : (rb ++ sb).size = 64 := by simp [rlen,slen]
    have left : (rb ++ sb).extract 0 32 = rb := ByteArray.extract_append_eq_left rlen.symm
    have right : (rb ++ sb).extract 32 64 = sb :=
      ByteArray.extract_append_eq_right rlen.symm (by omega)
    simpa [verify,keySize,bytes,left,right,rPoint,keyPoint,toInt_eq_littleEndian,scalar,ha,hr,Id.run,pure] using eq

end SafeVote.Sig.Ed25519
