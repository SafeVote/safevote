import SafeVote.Format2.ShuffleMembership
import SafeVote.Format2.ShuffleTransport

/-! Read one committed integer shuffle proof without joining the encoded
    chunks. Field assembly retains the decoded body and at most one unfinished
    field. Scalar and subgroup checks start only after the root and EOF check. -/
namespace SafeVote.Format2.ShuffleFile
open Profile ShuffleTransport

private structure Fields where
  reversed : List Bytes := []
  partialField : Bytes := .empty

private def Fields.push (s : Fields) (piece : Bytes) (last : Bool) : Fields :=
  let field := if s.partialField.isEmpty then piece else s.partialField ++ piece
  if last then ⟨field :: s.reversed, .empty⟩ else ⟨s.reversed, field⟩

private def Fields.body (s : Fields) (n w : Nat) : Check ShuffleProof.Body := do
  require s.partialField.isEmpty "proof.shuffle"
  let (permutation,rest) := s.reversed.reverse.splitAt n
  let (chain,rest) := rest.splitAt n
  let challenge :: sum :: product :: weighted :: rest := rest | throw "proof.shuffle"
  let (columns,rest) := rest.splitAt w
  let (links,permuted) := rest.splitAt n
  return ⟨permutation,chain,challenge,sum,product,weighted,columns,links,permuted⟩

private structure Cursor where
  index : Nat := 0
  fields : Fields := {}

private def appendFields (n w : Nat) (s : Fields) (chunk : Chunk) : Fields :=
  foldPayloads n w chunk.index chunk.bytes s Fields.push

private def takeChunk (n w : Nat) (state : Cursor) (chunk : Chunk) : Check (Bytes × Cursor) := do
  let digest ← digestAt n w state.index chunk
  return (digest, ⟨state.index+1, appendFields n w state.fields chunk⟩)

private def readLeaf [Monad m] (n w : Nat) (next : m (Option Chunk)) :
    StateT Cursor (ExceptT String m) Bytes := fun state => ExceptT.mk do
  let some chunk ← next | return .error "invalid-wire"
  return takeChunk n w state chunk

/-- Decode all nine fields, checking the same integer ranges and subgroup
    membership as ShuffleProof.read. The returned certificate is for these
    dimensions and these exact decoded point and scalar values. -/
def readChecked [Monad m] (n w : Nat) (expectedRoot : Digest) (next : m (Option Chunk))
    (workers : Nat := 8) : ExceptT String m {b : ShuffleProof.Body // ShuffleProof.Valid n w b} := do
  if positive : 0 < n ∧ 0 < w then
    unless n ≤ 50000 && w ≤ 256 do throw "limits.exceeded"
    let count := chunkCount (ShuffleCapacity.proofBytes n w)
    let ((_, root), state) ← (Log.Stream.roots (readLeaf n w next) 0 count).run {}
    if (← ExceptT.lift next).isSome then throw "invalid-wire"
    unless root == expectedRoot.val do throw "row.body-digest"
    let body ← ofExcept (state.fields.body n w)
    ofExcept (ShuffleMembership.checked workers n w positive body)
  else throw "invalid-arguments"

def read [Monad m] (n w : Nat) (expectedRoot : Digest) (next : m (Option Chunk)) :
    ExceptT String m ShuffleProof.Body :=
  Subtype.val <$> readChecked n w expectedRoot next

/-- The actual reader returned these chunks, in order, and authenticated
    each canonical slice at the indicated ordinal before consuming the next. -/
inductive Consumed {σ : Type} (n w : Nat) (next : StateM σ (Option Chunk)) :
    Nat → σ → List Chunk → σ → Prop where
  | nil (i s) : Consumed n w next i s [] s
  | cons {i s s' final c cs} (received : next.run s = (some c, s'))
      (digest : digestAt n w i c = .ok (Log.leafHash c.bytes))
      (rest : Consumed n w next (i+1) s' cs final) : Consumed n w next i s (c::cs) final

private theorem Consumed.append {σ} {n w i s mid final xs ys} {next : StateM σ (Option Chunk)}
    (left : Consumed n w next i s xs mid)
    (right : Consumed n w next (i+xs.length) mid ys final) :
    Consumed n w next i s (xs++ys) final := by
  induction left with
  | nil => simpa using right
  | cons received digest _ ih =>
    exact .cons received digest (ih (by simpa [Nat.add_assoc, Nat.add_comm 1] using right))

/-- Reference assembly of the accepted slices in a trace. The live reader
    carries only the field accumulator, not this list of chunks. -/
def assembled (n w : Nat) (cs : List Chunk) : Check ShuffleProof.Body :=
  (cs.foldl (appendFields n w) {}).body n w

private abbrev Layer (σ α : Type) := StateT Cursor (ExceptT String (StateM σ)) α

private def Outputs {σ α : Type} (a : Layer σ α) (before : Cursor) (s : σ)
    (value : α) (after : Cursor) (final : σ) : Prop :=
  (a.run before).run.run s = (.ok (value, after), final)

private theorem bind_outputs {σ α β} {x : Layer σ α} {f : α → Layer σ β} {before s v after final}
    (ok : Outputs (x >>= f) before s v after final) :
    ∃ a mid t, Outputs x before s a mid t ∧ Outputs (f a) mid t v after final := by
  unfold Outputs at *
  rw [StateT.run_bind, ExceptT.run_bind, StateT.run_bind] at ok
  rcases hx : (x.run before).run.run s with ⟨r,t⟩
  rw [hx] at ok
  cases r with
  | error => cases ok
  | ok both =>
    rcases both with ⟨a,mid⟩
    exact ⟨a,mid,t,rfl,ok⟩

private theorem pure_outputs {σ α} {a : α} {before s v after} {final : σ}
    (ok : Outputs (pure a) before s v after final) : a = v ∧ before = after ∧ s = final := by
  cases ok
  exact ⟨rfl,rfl,rfl⟩

private theorem leaf_outputs {σ n w} {next : StateM σ (Option Chunk)} {before s v after final}
    (ok : Outputs (readLeaf n w next) before s v after final) :
    ∃ c, next.run s = (some c, final) ∧ digestAt n w before.index c = .ok v ∧
      after = ⟨before.index+1, appendFields n w before.fields c⟩ := by
  change (do let some c ← next | return .error "invalid-wire"
             return takeChunk n w before c : StateM σ (Check (Bytes × Cursor))).run s =
          (.ok (v,after),final) at ok
  rw [StateT.run_bind] at ok
  rcases hx : next.run s with ⟨chunk,t⟩
  rw [hx] at ok
  cases chunk with
  | none => cases ok
  | some c =>
    change (takeChunk n w before c,t) = (.ok (v,after),final) at ok
    obtain ⟨value, rfl⟩ := Prod.mk.inj ok
    obtain ⟨d, dig, h⟩ := Checked.bind_ok.mp value
    have eq := Checked.pure_ok.mp h
    obtain ⟨rfl,rfl⟩ := Prod.mk.inj eq
    exact ⟨c,rfl,dig,rfl⟩

private theorem root_append {left right : List Chunk} {count : Nat} (large : 1 < count)
    (l : left.length = Log.split count) (r : right.length = count - Log.split count) :
    Log.mth ((left++right).map Chunk.bytes) =
      Log.nodeHash (Log.mth (left.map Chunk.bytes)) (Log.mth (right.map Chunk.bytes)) := by
  let lh := (left.map Chunk.bytes).map Log.leafHash
  let rh := (right.map Chunk.bytes).map Log.leafHash
  have ll : lh.length = Log.split count := by simpa [lh] using l
  have rr : rh.length = count - Log.split count := by simpa [rh] using r
  have hk := Log.split_lt (n := count) (by omega)
  have both : (lh++rh).length = count := by rw [List.length_append,ll,rr]; omega
  simp only [Log.mth,List.map_append]
  change Log.root (lh++rh) = Log.nodeHash (Log.root lh) (Log.root rh)
  rw [Log.root, dite_eq_right (by omega), both, ← ll, List.take_left, List.drop_left]

private theorem roots_outputs {σ : Type} {n w} {next : StateM σ (Option Chunk)} (count : Nat)
    {prior before s values after final}
    (ok : Outputs (Log.Stream.roots (readLeaf n w next) prior count) before s values after final) :
    ∃ cs : List Chunk, cs.length = count ∧ Consumed n w next before.index s cs final ∧
      after.index = before.index + count ∧ after.fields = cs.foldl (appendFields n w) before.fields ∧
      values.2 = Log.mth (cs.map Chunk.bytes) := by
  induction count using Nat.strongRecOn generalizing prior before s values after final with
  | ind count ih =>
    rw [Log.Stream.roots] at ok
    split at ok
    · rename_i zero
      subst count
      obtain ⟨rfl,rfl,rfl⟩ := pure_outputs ok
      exact ⟨[], rfl, .nil _ _, rfl, rfl, by simp [Log.mth,Log.root]⟩
    · split at ok
      · rename_i one
        subst count
        obtain ⟨v,mid,t,leaf,done⟩ := bind_outputs ok
        obtain ⟨rfl,rfl,rfl⟩ := pure_outputs done
        obtain ⟨c,rc,dg,rfl⟩ := leaf_outputs leaf
        have canonical := (digestAt_ok dg).2.2.2.2
        subst v
        exact ⟨[c],rfl,.cons rc dg (.nil _ _),rfl,rfl,by simp [Log.mth,Log.root]⟩
      · have hk := Log.split_lt (n := count) (by omega)
        have hp := Log.split_pos count
        obtain ⟨l,mid,t,left,rest⟩ := bind_outputs ok
        rcases l with ⟨ol,l⟩
        obtain ⟨r,mid',t',right,done⟩ := bind_outputs rest
        rcases r with ⟨orr,r⟩
        obtain ⟨rfl,rfl,rfl⟩ := pure_outputs done
        obtain ⟨ls,ll,lt,li,lf,lh⟩ := ih _ hk left
        obtain ⟨rs,rr,rt,ri,rf,rh⟩ := ih _ (by omega : count - Log.split count < count) right
        refine ⟨ls++rs, by rw [List.length_append,ll,rr]; omega, lt.append (by simpa [ll,←li] using rt),
          by omega, by rw [List.foldl_append, ←lf, ←rf], ?_⟩
        change Log.nodeHash l r = _
        change l = _ at lh
        change r = _ at rh
        rw [lh,rh,root_append (by omega : 1 < count) ll rr]

private theorem except_bind_outputs {σ α β} {x : ExceptT String (StateM σ) α}
    {f : α → ExceptT String (StateM σ) β} {s v final}
    (ok : (x >>= f).run.run s = (.ok v, final)) :
    ∃ a t, x.run.run s = (.ok a,t) ∧ (f a).run.run t = (.ok v,final) := by
  rw [ExceptT.run_bind, StateT.run_bind] at ok
  rcases hx : x.run.run s with ⟨r,t⟩
  rw [hx] at ok
  cases r with
  | error => cases ok
  | ok a => exact ⟨a,t,rfl,ok⟩

private theorem ofExcept_outputs {σ α : Type} (x : Check α) (v : α) (s t : σ)
    (ok : ((ofExcept x : ExceptT String (StateM σ) α).run.run s) = (.ok v,t)) :
    x = .ok v ∧ s = t := by
  cases x with
  | error => cases ok
  | ok => cases ok; exact ⟨rfl,rfl⟩

/-- Every successful read consumes the indicated ordered source chunks, and
    then observes EOF. Those same canonical bytes determine both the supplied
    RFC 9162 root and the returned checked body. -/
theorem readChecked_ok {σ : Type} {n w workers} {expected : Digest} {next : StateM σ (Option Chunk)}
    {initial final : σ} {b : {b : ShuffleProof.Body // ShuffleProof.Valid n w b}}
    (ok : (readChecked n w expected next workers).run.run initial = (.ok b, final)) :
    (0 < n ∧ n ≤ 50000) ∧ (0 < w ∧ w ≤ 256) ∧
    ∃ cs exhausted, cs.length = chunkCount (ShuffleCapacity.proofBytes n w) ∧
      Consumed n w next 0 initial cs exhausted ∧ next.run exhausted = (none, final) ∧
      Log.mth (cs.map Chunk.bytes) = expected.val ∧ assembled n w cs = .ok b.val ∧
      ShuffleProof.Valid n w b.val := by
  unfold readChecked at ok
  split at ok
  · rename_i pos
    by_cases bounds : n ≤ 50000 ∧ w ≤ 256
    · simp only [bounds.1,bounds.2,decide_true,Bool.and_self,
        ↓reduceIte] at ok
      obtain ⟨⟨values,cursor⟩,s,tree,tail⟩ := except_bind_outputs ok
      obtain ⟨cs,length,trace,_,fields,root⟩ := roots_outputs _ tree
      obtain ⟨last,t,received,finish⟩ := except_bind_outputs tail
      change (match next.run s with | (x,t) => (Except.ok (ε := String) x,t)) = (Except.ok last,t) at received
      rcases hx : next.run s with ⟨v,t'⟩
      rw [hx] at received
      cases received
      cases last with
      | some => cases finish
      | none =>
        by_cases eq : values.2 = expected.val
        · simp only [Option.isSome_none, Bool.false_eq_true, ↓reduceIte, eq,beq_self_eq_true] at finish
          obtain ⟨input,t'',parsed,checkedBody⟩ := except_bind_outputs finish
          obtain ⟨hp,rfl⟩ := ofExcept_outputs _ _ _ _ parsed
          obtain ⟨hc,rfl⟩ := ofExcept_outputs _ _ _ _ checkedBody
          change cursor.fields = cs.foldl (appendFields n w) {} at fields
          exact ⟨⟨pos.1,bounds.1⟩,⟨pos.2,bounds.2⟩,cs,s,length,trace,hx,root.symm.trans eq,
            by simpa [assembled,←fields,ShuffleMembership.checked_val hc] using hp, b.property⟩
        · simp [eq] at finish
          cases finish
    · have invalid : (decide (n ≤ 50000) && decide (w ≤ 256)) = false := by by_cases hn : n ≤ 50000 <;> simp [hn] <;> omega
      simp [invalid] at ok
      cases ok
  · cases ok

end SafeVote.Format2.ShuffleFile
