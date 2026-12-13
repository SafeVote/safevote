import SafeVote.Format2.AccountScan

/-! # Verify all admissions in a bounded pre-close snapshot

Authenticate the ceremony, roll, lock and witnessed log before routing the
ordered ballot evidence through the indexed accounts. The scan reconstructs
the reference contract for every registered handle. -/

namespace SafeVote.Format2.Audit
open Profile

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin : Digest} {raw : Bytes}

def inputs (x : Input) (expected : Digest) (result : Ceremony.Result) : Definition.Inputs :=
  ⟨ContestProof.digest x.rollHead, result.digest, result.keys, result.entries, expected⟩

structure Checked (d : Definition.Checked caps mode pin raw) (expected : Digest) (x : Input) (throughCanvass : Bool := false) where
  roster : Roll.Audited d.election.units (ContestProof.digest x.rollHead) x.rollHead
    (x.roll.map Prod.fst)
  bounded : roster.head.size.toNat ≤ d.election.policy.limits.roll
  result : Ceremony.Result
  replayed : Ceremony.replay d ⟨256,256⟩ x.rows x.ceremonyBodies = .ok result
  seed : Definition.Style
  view : LockedLog.Checked (d.config (inputs x expected result) seed) x.rows x.note x.lock throughCanvass
  scan : Scanned (d.config (inputs x expected result) seed) d.election.styles x
    view.witnessed.changes

def Checked.initialIndex {d : Definition.Checked caps mode pin raw} {expected : Digest}
    {x : Input} {scope : Bool} (v : Checked d expected x scope) := v.scan.initialIndex

theorem Checked.complete {d : Definition.Checked caps mode pin raw} {expected : Digest}
    {x : Input} {scope : Bool} (v : Checked d expected x scope) :
    Complete (d.config (inputs x expected v.result) v.seed) d.election.styles x
      v.view.witnessed.changes := v.scan.complete

/-- Reuse the admission checks for the closed log. The result authenticates
    admissions only. The lifecycle reader separately checks every close and decision. -/
def admissions (d : Definition.Checked caps mode pin raw) (expected : Digest) (x : Input)
    (throughCanvass : Bool) (workload : Workload := .preview) : Check (Checked d expected x throughCanvass) := do
  require (fits x 0 workload) "limits.exceeded"
  let projection ← RollPrefix.projectChecked x.rows
  let roster ← Roll.audit d.election.units (ContestProof.digest x.rollHead) x.rollHead
    (x.roll.map Prod.fst)
  if bounded : roster.head.size.toNat ≤ d.election.policy.limits.roll then
    match replayed : Ceremony.replay d ⟨256,256⟩ x.rows x.ceremonyBodies with
    | .error code => throw code
    | .ok result =>
      let n := d.election.authorities.guardians.length
      require (result.keys.count.toNat == n && result.entries.length == n * (n + 1))
        "ceremony.incomplete"
      -- The shared prefix needs no ballot style. Each leaf selects its
      -- own from the same pinned definition before any ballot check.
      let seed :: _ := d.election.styles | throw "definition.invalid"
      let c := d.config (inputs x expected result) seed
      let view ← LockedLog.authenticate c x.rows x.note x.lock throughCanvass (some projection)
      let scan ← scanAccounts c d.election.styles x view.witnessed.changes workload
      return ⟨roster, bounded, result, replayed, seed, view, scan⟩
  else throw "limits.exceeded"

def verify (d : Definition.Checked caps mode pin raw) (expected : Digest) (x : Input) :
    Check (Checked d expected x) := admissions d expected x false

/-- In a successful audit the complete index in roll order commits to
    exactly the root of the roll head authenticated by the election lock. -/
theorem Checked.index_root {d : Definition.Checked caps mode pin raw} {expected : Digest}
    {x : Input} {scope : Bool} (v : Checked d expected x scope) :
    Log.mth (v.initialIndex.roster.map (fun r => r.pair.1)) = v.roster.head.root.val := by
  have ordered := congrArg (List.map Prod.fst) v.initialIndex.ordered
  rw [List.map_map] at ordered
  exact (congrArg Log.mth ordered).trans v.roster.root

theorem Checked.pins {d : Definition.Checked caps mode pin raw} {expected : Digest} {x : Input}
    {scope : Bool} (v : Checked d expected x scope) :
    sha raw = v.view.locked.body.definitionDigest.val ∧
    sha x.rollHead = v.view.locked.body.rollHeadDigest.val ∧
    ElectionContext.election pin (ContestProof.digest x.rollHead)
      v.result.digest v.result.keys = expected := by
  refine ⟨?_, ?_, v.view.locked.election.1⟩
  · rw [d.pinned, v.view.locked.definition]
    rfl
  · rw [v.view.locked.roll]
    rfl

end SafeVote.Format2.Audit
