import SafeVote.Format2.Definition

/-! # Optional definition history before the lock (§4.8)

Start at a pinned, validated definition. Supply earlier bodies newest first.
An office can serve a prefix of the history or none at all. Earlier drafts
must decode and link, but their election rules need not pass validation.
This reader never fetches drafts and does not authenticate the lock. -/

namespace SafeVote.Format2.DefinitionHistory
open Profile Cbor

/-- A link names exact canonical bytes and decreases the version number
    by one in natural numbers, without unsigned wraparound. -/
inductive Chain : UInt64 → Option Digest → List Bytes → UInt64 → Option Digest → Prop where
  | stop {n previous} : Chain n previous [] n previous
  | step {n digest body value m previous rest oldest next}
      (pinned : sha body = digest.val)
      (canonical : body = Cbor.encode value)
      (link : Definition.version value = .ok (m, previous))
      (before : m.toNat + 1 = n.toNat)
      (tail : Chain m previous rest oldest next) :
      Chain n (some digest) (body :: rest) oldest next

private def walk (n : UInt64) (previous : Option Digest) (prior : List Bytes) :
    Check { last : UInt64 × Option Digest // Chain n previous prior last.1 last.2 } :=
  match prior with
  | [] => .ok ⟨(n, previous), .stop⟩
  | body :: rest => match previous with
    | none => .error "definition.history"
    | some digest => do
      if pinned : sha body = digest.val then
        require (withinNodes body 262144 1 0) "limits.exceeded"
        match decoded : Cbor.decode ⟨16, Authorities.maxBytes⟩ body with
        | .error e => throw e.code
        | .ok value =>
          match link : Definition.version value with
          | .error "definition.invalid" => throw "definition.history"
          | .error e => throw e
          | .ok (m, prev) =>
            if before : m.toNat + 1 = n.toNat then
              let last ← walk m prev rest
              return ⟨last.val, .step pinned (Cbor.encode_of_decode decoded) link before last.property⟩
            else throw "definition.history"
      else throw "row.body-digest"

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin : Digest} {raw : Bytes}
  {d : Definition.Checked caps mode pin raw} {prior : List Bytes}

structure Checked (d : Definition.Checked caps mode pin raw) (prior : List Bytes) where
  number : UInt64
  previous : Option Digest
  oldest : UInt64
  next : Option Digest
  start : Definition.version d.value = .ok (number, previous)
  chain : Chain number previous prior oldest next

/-- Local work limits apply to the optional history separately from the
    pinned definition. Check list length before walking the supplied bodies. -/
def verify (d : Definition.Checked caps mode pin raw) (prior : List Bytes) :
    Check (Checked d prior) := do
  require ((prior.take 65).length ≤ 64) "limits.exceeded"
  require (prior.all fun b => b.size ≤ Authorities.maxBytes) "row.oversize"
  require (prior.foldl (fun n b => n + b.size) 0 ≤ 16 * 1024 * 1024) "limits.exceeded"
  match start : Definition.version d.value with
  | .error e => throw e
  | .ok (number, previous) =>
    let last ← walk number previous prior
    return ⟨number, previous, last.val.1, last.val.2, start, last.property⟩

/-- A validated definition never needs a draft to be supplied, even
    when its own previous digest is present. -/
theorem optional (d : Definition.Checked caps mode pin raw) :
    ∃ result, verify d [] = .ok result := by
  obtain ⟨n, previous, version⟩ := d.versioned
  exact ⟨⟨n, previous, n, previous, version, .stop⟩, by
    simp [verify, walk, require, Bind.bind, Except.bind, pure, Except.pure]
    split
    · next err => rw [version] at err; contradiction
    · next found => cases Except.ok.inj (found.symm.trans version); rfl⟩

theorem Chain.span {n previous prior oldest next} (h : Chain n previous prior oldest next) :
    oldest.toNat + prior.length = n.toNat := by
  induction h with
  | stop => rfl
  | step _ _ _ before _ ih => rw [List.length_cons]; omega

/-- Every served body has the exact number implied by its distance from
    the pinned definition. The first supplied predecessor is at index zero. -/
theorem Chain.atIndex {n previous prior oldest next} (h : Chain n previous prior oldest next)
    {i : Nat} {body : Bytes} (hit : prior[i]? = some body) :
    ∃ value m prev, body = Cbor.encode value ∧ Definition.version value = .ok (m, prev) ∧
      m.toNat + (i + 1) = n.toNat := by
  induction h generalizing i with
  | stop => simp at hit
  | step _ canonical link before _ ih =>
    cases i with
    | zero =>
      cases Option.some.inj hit
      exact ⟨_, _, _, canonical, link, before⟩
    | succ i =>
      obtain ⟨value, m, prev, bytes, read, number⟩ := ih (i := i) hit
      exact ⟨value, m, prev, bytes, read, by omega⟩

theorem Chain.end_link {n previous prior oldest next} (h : Chain n previous prior oldest next)
    {value} (start : Definition.version value = .ok (n, previous)) :
    0 < oldest.toNat ∧ (next = none ↔ oldest.toNat = 1) := by
  induction h generalizing value with
  | stop => exact Definition.version_ok start
  | step _ _ link _ _ ih => exact ih link

/-- The report accounts for all served versions. A missing continuation
    indicates that the history reached version one. -/
theorem Checked.reach (h : Checked d prior) :
    h.oldest.toNat + prior.length = h.number.toNat ∧ 0 < h.oldest.toNat ∧
      (h.next = none ↔ h.oldest.toNat = 1) :=
  ⟨h.chain.span, h.chain.end_link h.start⟩

end SafeVote.Format2.DefinitionHistory
