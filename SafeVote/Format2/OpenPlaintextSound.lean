import SafeVote.Format2.OpenPlaintext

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

end SafeVote.Format2.OpenPlaintext
