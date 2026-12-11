import SafeVote.Format2.OpenPlaintext
import SafeVote.Format2.ShuffleOpening

/-! Complete mark-column coverage for a final stage in the marks-only profile.
Contest and row origins are supplied by the checked unit. -/
namespace SafeVote.Format2.OpenPlaintext
open Profile

def rowMarks (ballot : BallotsRow.Opened) : List UInt64 := ballot.marks.val.flatMap Subtype.val

private theorem width_sum (layout : List Contest) (a : Nat) :
    layout.foldl (fun acc c => acc + c.width) a = a + (layout.map Contest.width).sum := by
  induction layout generalizing a with
  | nil => simp
  | cons c cs ih => simp [ih,Nat.add_assoc]

private theorem markWidthsOnly {layout : List Contest}
    (plain : ∀ c ∈ layout, c.text = none) :
    layout.map Contest.width = layout.map Contest.markColumns := by
  apply List.map_congr_left
  intro c hc
  simp [Contest.width,plain c hc]

theorem RowAt.all_mark_columns {code root keys stage layout tables k r ballot}
    (e : RowAt code root keys stage layout tables k r ballot)
    (plain : ∀ c ∈ layout, c.text = none) : (rowMarks ballot).length = e.row.size := by
  rw [e.width,unitWidth,width_sum,Nat.zero_add,markWidthsOnly plain,← e.markWidths]
  exact List.length_flatMap

private theorem flat_position (xs : List (BallotsRow.Items UInt64 0)) {t : Nat} {m : UInt64}
    (atValue : (xs.flatMap Subtype.val)[t]? = some m) :
    ∃ i j ms, xs[i]? = some ms ∧ ms.val[j]? = some m ∧
      offset (fun (rs : BallotsRow.Items UInt64 0) => rs.val.length) xs i + j = t := by
  induction xs generalizing t with
  | nil => simp at atValue
  | cons x xs ih =>
    rw [List.flatMap_cons] at atValue
    by_cases before : t < x.val.length
    · rw [List.getElem?_append_left before] at atValue
      exact ⟨0,t,x,rfl,atValue,by simp [offset]⟩
    · have later : x.val.length ≤ t := Nat.le_of_not_gt before
      rw [List.getElem?_append_right later] at atValue
      obtain ⟨i,j,ms,hm,hv,pos⟩ := ih atValue
      refine ⟨i+1,j,ms,hm,hv,?_⟩
      simp only [offset,List.take_succ_cons,List.map_cons,List.sum_cons] at pos ⊢
      omega

/-- At any absolute ciphertext index in this final row there is a signed
mark at that same index, with its successful share verification. -/
theorem RowAt.flat_mark {code root keys stage layout tables k r ballot}
    (e : RowAt code root keys stage layout tables k r ballot)
    (plain : ∀ c ∈ layout, c.text = none) {t : Nat} {m : UInt64}
    (atValue : (rowMarks ballot)[t]? = some m) :
    ∃ i j c ms, layout[i]? = some c ∧ ballot.marks.val[i]? = some ms ∧ ms.val[j]? = some m ∧
      offset Contest.width layout i + j = t ∧
      Nonempty (MarkAt code root keys stage layout tables k r i j c m) := by
  obtain ⟨i,j,ms,hm,hv,pos⟩ := flat_position ballot.marks.val atValue
  have eq := e.markWidths.trans (markWidthsOnly plain).symm
  have len := congrArg List.length eq
  simp only [List.length_map] at len
  have inside := (List.getElem?_eq_some_iff.mp hm).choose
  have hc : i < layout.length := by omega
  let c := layout[i]
  have found : layout[i]? = some c := List.getElem?_eq_getElem hc
  refine ⟨i,j,c,ms,found,hm,hv,?_,⟨e.mark found hm hv⟩⟩
  simpa only [offset,List.map_take,eq] using pos

/-- For a marks-only final row, compare the complete reported vector with
a vector of encryption witnesses (nonce, value), in ciphertext order. The
truthfulness premise concerns exactly the signed factor at each selected
guardian and column. -/
theorem RowAt.honest_row {code root keys stage layout tables k r ballot}
    (e : RowAt code root keys stage layout tables k r ballot)
    (plain : ∀ c ∈ layout, c.text = none) (rest : List Nat) (witnesses : List (Nat × Nat))
    (members : ∀ x ∈ rest, member x = true) (degree : rest.length < e.guardians.length)
    (width : witnesses.length = e.row.size)
    (encrypted : ∀ (t : Nat) (w : Nat × Nat), witnesses[t]? = some w → ∃ a b, e.row[t]? = some (a,b) ∧
      (⟨num a,num b⟩ : Cipher) = int4096.lifted keys.joint w.1 w.2)
    (small : ∀ w ∈ witnesses, w.2 < q)
    (truthful : ∀ (t : Nat) (w : Nat × Nat), witnesses[t]? = some w → ∀ guardian ∈ e.guardians, ∀ (f : SumShares.Factor),
      guardian.2[t]? = some f → int4096.HonestShare (keys.joint :: rest) guardian.1.toNat
        (int4096.lifted keys.joint w.1 w.2) (num f.1)) :
    (rowMarks ballot).map UInt64.toNat = witnesses.map Prod.snd := by
  have count := (e.all_mark_columns plain).trans width.symm
  apply List.ext_getElem (by simpa using count)
  intro t left right
  simp only [List.length_map] at left right
  let m := (rowMarks ballot)[t]
  let w := witnesses[t]
  have hm : (rowMarks ballot)[t]? = some m := List.getElem?_eq_getElem left
  have hw : witnesses[t]? = some w := List.getElem?_eq_getElem right
  obtain ⟨i,j,c,marks,hc,hms,hv,pos,_⟩ := e.flat_mark plain hm
  obtain ⟨_,a,b,ds,atRow,_,factors,_,unique⟩ := (e.mark hc hms hv).honest_mark
  change e.row[offset Contest.width layout i+j]? = some (a,b) at atRow
  rw [pos] at atRow
  obtain ⟨a',b',ct,henc⟩ := encrypted t w hw
  cases Option.some.inj (atRow.symm.trans ct)
  simp only [List.getElem_map]
  apply unique rest w.1 w.2 members (by simpa [WriteInOpening.indices,RowAt.mark] using degree)
    (small w (List.mem_iff_getElem?.mpr ⟨t,hw⟩)) henc
  intro z hz
  obtain ⟨gi,slot⟩ := List.mem_iff_getElem?.mp hz
  obtain ⟨hid,hd⟩ := List.getElem?_zip_eq_some.mp slot
  change (WriteInOpening.indices e.guardians)[gi]? = some z.1 at hid
  simp only [WriteInOpening.indices,List.getElem?_map] at hid
  obtain ⟨guardian,hg,id⟩ := Option.map_eq_some_iff.mp hid
  obtain ⟨_,f,_,hf,_,_,dsAt⟩ := factors gi guardian hg
  rw [pos] at hf
  have equal := Option.some.inj (hd.symm.trans dsAt)
  rw [← id,equal]
  exact truthful t w hw guardian (List.mem_iff_getElem?.mpr ⟨gi,hg⟩) f hf

/-- Honesty at the actual signed factor and key for each selected guardian
of this final-stage row. -/
def RowAt.Truthful {code root keys stage layout tables k r ballot}
    (e : RowAt code root keys stage layout tables k r ballot) : Prop :=
  ∀ (t : Nat) (cell : ShuffleOpening.Cell), e.row[t]? = some cell →
    ∀ guardian ∈ e.guardians, ∀ (f : SumShares.Factor), guardian.2[t]? = some f →
      ∃ registered, keys.shares[guardian.1.toNat-1]? = some registered ∧
        int4096.SameLog g (ShuffleOpening.decode cell).a registered (num f.1)

private theorem choose_nonces {key : Nat} {row : List ShuffleOpening.Cell} {values : List Nat}
    (aligned : ShuffleOpening.Aligned (ShuffleOpening.Encrypts key) row values) :
    ∃ ws : List (Nat × Nat), ws.map Prod.snd = values ∧ ws.length = row.length ∧
      (∀ w ∈ ws, w.2 < q) ∧ ∀ (t : Nat) (w : Nat × Nat), ws[t]? = some w →
        row[t]? = some (ShuffleOpening.encode (int4096.lifted key w.1 w.2)) := by
  induction aligned with
  | nil => exact ⟨[],rfl,rfl,by simp,by simp⟩
  | @cons cell m cells ms enc _ ih =>
    obtain ⟨bound,nonce,rfl⟩ := enc
    obtain ⟨ws,values,sz,small,atCell⟩ := ih
    refine ⟨(nonce,m)::ws,by simp [values],by simp [sz],?_,?_⟩
    · intro w hw
      rcases List.mem_cons.mp hw with rfl | h
      · exact bound
      · exact small w h
    · intro t w hw
      cases t with
      | zero => cases hw; rfl
      | succ t => exact atCell t w hw

private theorem roster {code root keys threshold stage layout tables bodies}
    (checked : checkBodies code root keys threshold stage layout tables bodies = .ok ()) :
    0 < unitWidth layout ∧ tables.length = threshold ∧ ∀ t ∈ tables,
      1 ≤ t.guardian.toNat ∧ t.guardian.toNat ≤ keys.count.toNat := by
  unfold checkBodies at checked
  obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp checked
  obtain ⟨_,hw,tail⟩ := Profile.Checked.bind_ok.mp tail
  obtain ⟨_,_,tail⟩ := Profile.Checked.bind_ok.mp tail
  obtain ⟨_,hq,_⟩ := Profile.Checked.bind_ok.mp tail
  have w := Profile.Checked.require_ok.mp hw
  have a := Profile.Checked.require_ok.mp hq
  simp only [Bool.and_eq_true,decide_eq_true_eq,beq_iff_eq,List.all_eq_true] at a w
  refine ⟨w.1,a.1.1.2,?_⟩
  intro t ht
  obtain ⟨⟨lo,hi⟩,_⟩ := a.2 t ht
  exact ⟨UInt64.lt_iff_toNat_lt.mp lo,UInt64.le_iff_toNat_le.mp hi⟩

/-- A row arriving from the shuffle relation already has an aligned
plaintext vector. Honest factors under the registered ceremony keys make
the signed mark vector exactly that vector, with no nonce supplied by the caller. -/
theorem RowAt.honest_values {code root keys stage layout tables k r ballot}
    (e : RowAt code root keys stage layout tables k r ballot) {threshold : Nat}
    {bodies : Array BallotsRow.Body} {values : List Nat}
    (plain : ∀ c ∈ layout, c.text = none)
    (aligned : ShuffleOpening.Aligned (ShuffleOpening.Encrypts keys.joint) e.row.toList values)
    (certified : CeremonyKeys.ShareKeys keys threshold)
    (checked : checkBodies code root keys threshold stage layout tables bodies = .ok ())
    (truthful : e.Truthful) : (rowMarks ballot).map UInt64.toNat = values := by
  obtain ⟨positive,sz,ranges⟩ := roster checked
  have hasMark : 0 < (rowMarks ballot).length := by rw [e.all_mark_columns plain,e.width]; exact positive
  obtain ⟨i,j,c,ms,hc,hm,hv,_,_⟩ := e.flat_mark plain (List.getElem?_eq_getElem hasMark)
  have order : WriteInOpening.indices e.guardians = tables.map (fun t => t.guardian.toNat) :=
    (e.mark hc hm hv).guardian_order
  have length := congrArg List.length order
  simp only [WriteInOpening.indices,List.length_map] at length
  obtain ⟨rest,degree,members,registeredAt⟩ := certified
  obtain ⟨ws,hvalues,n,small,selected⟩ := choose_nonces aligned
  rw [← hvalues]
  refine e.honest_row plain rest ws members (by omega) (by simpa using n) ?_ small ?_
  · intro t w hw
    let ct := int4096.lifted keys.joint w.1 w.2
    have enc : e.row[t]? = some (ShuffleOpening.encode ct) := by simpa [ct] using selected t w hw
    exact ⟨_,_,enc,ShuffleOpening.decode_encode (int4096_laws.lifted_inGroup keys.member _ _)⟩
  · intro t w hw guardian hg f hf
    let ct := int4096.lifted keys.joint w.1 w.2
    have enc : e.row[t]? = some (ShuffleOpening.encode ct) := by simpa [ct] using selected t w hw
    obtain ⟨key,found,honest⟩ := truthful t _ enc guardian hg f hf
    have memberId : guardian.1.toNat ∈ WriteInOpening.indices e.guardians :=
      List.mem_map.mpr ⟨guardian,hg,rfl⟩
    rw [order] at memberId
    obtain ⟨table,ht,id⟩ := List.mem_map.mp memberId
    have limits := ranges table ht
    rw [id] at limits
    rw [registeredAt _ limits.1 limits.2] at found
    rw [← Option.some.inj found,ShuffleOpening.decode_encode
      (int4096_laws.lifted_inGroup (key := keys.joint) keys.member w.1 w.2)] at honest
    exact honest

end SafeVote.Format2.OpenPlaintext
