import SafeVote.Sig.MlPoly

/-! FIPS 204 Algorithm 32. Matrix entries are sampled from the seed followed
by the column byte and the row byte, in that order. -/
namespace SafeVote.Sig.MlSpec

private def matrixSeed (M : ByteArray) (r s : Nat) : ByteArray :=
  M ++ ⟨#[s.toUInt8]⟩ ++ ⟨#[r.toUInt8]⟩

private theorem one_byte (n : Nat) : MlDsa.IntegerToBytes n 1 = ⟨#[n.toUInt8]⟩ := by
  simp only [MlDsa.IntegerToBytes, Std.Legacy.Range.forIn_eq_forIn_range']
  change ByteArray.empty.push (n%256).toUInt8 = _
  rw [show (n%256).toUInt8 = n.toUInt8 by apply UInt8.toNat_inj.mp; simp]
  rfl

private abbrev Scan (β γ : Type) := Option γ × Array β

private def scanStep (failure : γ) (f : α → Option β) (i : α) (st : Scan β γ) :
    Id (ForInStep (Scan β γ)) :=
  match f i with
  | some v => pure (.yield (none, st.2.push v))
  | _ => pure (.done (some failure, st.2))

private def dispatch (st : Scan β γ) (bad : γ → δ) (good : Array β → δ) : δ :=
  match st.1 with
  | some err => bad err
  | none => good st.2

private theorem scan_eq (failure : γ) (f : α → Option β) (xs : List α)
    (acc : Array β) (bad : γ → δ) (good : Array β → δ) :
    dispatch (forIn (m := Id) xs ((none,acc) : Scan β γ) (scanStep failure f)) bad good =
    match xs.mapM f with
    | none => bad failure
    | some vs => good (acc ++ vs.toArray) := by
  induction xs generalizing acc with
  | nil => simp [dispatch,pure]
  | cons x xs ih =>
    cases hx : f x with
    | none => simp [List.forIn_cons,scanStep,hx,dispatch,pure,bind]
    | some b =>
      simp only [List.forIn_cons,scanStep,hx,bind,pure,List.mapM_cons,Option.bind_some]
      rw [ih]
      cases xs.mapM f <;> simp [-Array.append_singleton,Array.push_eq_append,Array.append_assoc]

private def matrixRow (p : MlDsa.Params) (M : ByteArray) (r : Nat) : Option (Array MlDsa.Poly) :=
  List.toArray <$> (List.range p.ℓ).mapM (fun s => sample (matrixSeed M r s))

def expand (p : MlDsa.Params) (M : ByteArray) : Option (Array (Array MlDsa.Poly)) :=
  List.toArray <$> (List.range p.k).mapM (matrixRow p M)

theorem expand_eq (p : MlDsa.Params) (M : ByteArray) : MlDsa.ExpandA p M = expand p M := by
  simp only [MlDsa.ExpandA, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.div_one, Nat.add_sub_cancel, ← List.range_eq_range', one_byte, sample_eq]
  let entry := fun r s => sample (matrixSeed M r s)
  let rowLoop (r : Nat) (st : Scan (Array MlDsa.Poly) (Option (Array (Array MlDsa.Poly)))) :
      Id (ForInStep (Scan (Array MlDsa.Poly) (Option (Array (Array MlDsa.Poly))))) :=
    dispatch (forIn (m := Id) (List.range p.ℓ) (none,#[]) (scanStep none (entry r)))
      (fun err => .done (some err, st.2)) (fun row => .yield (none, st.2.push row))
  simp only [bind, pure, Id.run]
  have cell_eq (r : Nat) :
      (fun (s : Nat) (st : Scan MlDsa.Poly (Option (Array (Array MlDsa.Poly)))) =>
        MlDsa.ExpandA.match_1 (fun _ => Id (ForInStep (Scan MlDsa.Poly
            (Option (Array (Array MlDsa.Poly))))))
          (sample (M ++ ⟨#[s.toUInt8]⟩ ++ ⟨#[r.toUInt8]⟩))
          (fun a => ForInStep.yield (none, st.2.push a))
          (fun _ => ForInStep.done (some none, st.2))) = scanStep none (entry r) := by
    funext s st
    unfold scanStep entry matrixSeed
    cases sample _ <;> rfl
  simp only [cell_eq]
  change dispatch (forIn (m := Id) (List.range p.k) (none,#[]) rowLoop) id some = expand p M
  have row_eq : rowLoop = scanStep none (matrixRow p M) := by
    funext r st
    unfold rowLoop
    rw [scan_eq]
    unfold scanStep matrixRow
    cases (List.range p.ℓ).mapM (entry r) <;> simp [pure]
  rw [row_eq, scan_eq]
  unfold expand
  cases (List.range p.k).mapM (matrixRow p M) <;> simp

end SafeVote.Sig.MlSpec
