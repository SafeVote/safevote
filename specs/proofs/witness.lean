module

public import Quint

/-! Witness quorum safety for every value of the constants of `witnessGeneral` in ../witness.qnt:
any set of witnesses, any quorums of which every two share an honest witness, any tree of boards.

Checked by
`quint verify witness.qnt --backend veil --main witnessGeneral --proofs proofs/witness.lean
--invariants oneCertifiedClose certifiedPrefixesOrdered closeExtendsCertifiedPrefixes`.
The ten invariants that `witnessGeneral` declares are inductive together. Veil states one theorem
for the initializer and one for each action and invariant, and `holds_by_invariants` assembles
them. With `veil.smt.trust` off, every solver answer is replayed as a proof that Lean's kernel
checks, so the three theorems rest on Lean's standard axioms only. -/

set_option veil.smt.trust false

quint_module "../witness.qnt" (main := witnessGeneral) (smt := true)

#gen_theorems

theorem oneCertifiedClose_holds : holds% oneCertifiedClose := by
  holds_by_invariants

theorem certifiedPrefixesOrdered_holds : holds% certifiedPrefixesOrdered := by
  holds_by_invariants

theorem closeExtendsCertifiedPrefixes_holds : holds% closeExtendsCertifiedPrefixes := by
  holds_by_invariants

end witnessGeneral
