import SafeVote.Format2.ShuffleChain
import SafeVote.Format2.ShuffleOpening

/-! Connect a verified mix chain to the row relation used to prove correct
    opening. Each stage has its own soundness premise for its exact transcript. -/
namespace SafeVote.Format2.ShuffleStages
open Profile ShuffleChain

/-- One premise per actual link, in chain order. Each statement fixes the election
    scope, predecessor digest, input and output matrices, mixer and proof bytes. -/
def Truth (scope : Scope) (index : Nat) (input : Digest) (prior : ShuffleTranscript.Rows) :
    List MixRow.Stage → Prop
  | [] => True
  | stage :: rest =>
    (ShuffleTranscript.Verified (context scope index input stage) prior (rows stage) stage.proof →
      ShuffleOpening.Stage (num scope.key) prior (rows stage)) ∧
    Truth scope (index + 1) stage.output.final (rows stage) rest

private theorem to_last {scope : Scope} {index : Nat} {input : Digest}
    {initial : ShuffleTranscript.Rows} {stages : List MixRow.Stage}
    (links : Links scope index input initial stages) (truth : Truth scope index input initial stages) :
    ShuffleOpening.Stages (num scope.key) initial (stages.map rows)
      ((stages.map rows).getLastD initial) := by
  induction links with
  | nil => exact .nil _
  | cons head _ ih =>
    obtain ⟨verified⟩ := head
    rw [List.map_cons, List.getLastD_cons]
    exact .cons (truth.1 verified) (ih truth.2)

/-- If each checked transcript establishes its own row permutation and reencryption,
    the opening theorem applies to the selected stages and their actual last matrix. -/
theorem of_links {scope : Scope} {index : Nat} {input : Digest}
    {initial : ShuffleTranscript.Rows} {stages : Array MixRow.Stage} {final : MixRow.Stage}
    (links : Links scope index input initial stages.toList) (last : stages.back? = some final)
    (truth : Truth scope index input initial stages.toList) :
    ShuffleOpening.Stages (num scope.key) initial (stages.toList.map rows) (rows final) := by
  simpa only [List.getLastD_eq_getLast?, List.getLast?_map, Array.getLast?_toList,
    last, Option.map_some, Option.getD_some] using to_last links truth

end SafeVote.Format2.ShuffleStages
