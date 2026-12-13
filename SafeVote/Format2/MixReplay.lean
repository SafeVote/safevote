import SafeVote.Format2.MixFile
import SafeVote.Format2.MixOutput
import SafeVote.Format2.ShuffleFile
import SafeVote.Format2.ShuffleLarge

/-! Replay one complete unit with detached proofs. Authenticate every header
before reading data. Consume the output and proof of each stage exactly once.
The next stage uses the matrix just verified and its signed predecessor ID. -/
namespace SafeVote.Format2.MixReplay
open Profile ShuffleTranscript

structure Source (m : Type → Type) where
  output : m (Option Bytes)
  proof : m (Option ShuffleTransport.Chunk)

def context (scope : ShuffleChain.Scope) (s : MixFile.Stage) : Context :=
  ⟨scope.code,scope.root,scope.unit,s.body.stage,s.body.mixer,s.body.input,scope.key⟩

def matrix (out : OpenRow.SuppliedStage) : Rows := MixOutput.rows out.chunks

structure Step (scope : ShuffleChain.Scope) (s : MixFile.Stage) (prior : Rows)
    (out : OpenRow.SuppliedStage) : Prop where
  unit : out.unit = scope.unit
  final : out.final = s.entry.id
  accepted : ∃ b, ShuffleLarge.Accepted (context scope s) prior (matrix out) b
    s.body.file.count.toNat s.body.file.width.toNat

private def step [Monad m] (scope : ShuffleChain.Scope) (s : MixFile.Stage)
    (prior : Rows) (source : Source m) :
    ExceptT String m {out // Step scope s prior out} := do
  let n := s.body.file.count.toNat
  let w := s.body.file.width.toNat
  let chunks ← MixOutput.readChunks n w s.body.chunks.val source.output
  let out : OpenRow.SuppliedStage := ⟨scope.unit,s.entry.id,chunks⟩
  let ⟨body,valid⟩ ← ShuffleFile.readChecked n w s.body.file.root source.proof
  match ok : ShuffleLarge.verifyChecked (context scope s) prior (matrix out) body n w valid with
  | .error reason => throw reason
  | .ok () => return ⟨out,rfl,rfl,body,ShuffleLarge.verifyChecked_exact valid ok⟩

/-- The intermediate matrices are existential witnesses, erased by Lean.
The runtime result retains only the final chunk boundaries for opening. -/
inductive Replay (scope : ShuffleChain.Scope) : Rows → List MixFile.Stage →
    OpenRow.SuppliedStage → Prop where
  | last {s prior out} (ok : Step scope s prior out) : Replay scope prior [s] out
  | more {s t rest prior middle out} (ok : Step scope s prior middle)
      (tail : Replay scope (matrix middle) (t::rest) out) :
      Replay scope prior (s::t::rest) out

private def walk [Monad m] (scope : ShuffleChain.Scope) (prior : Rows)
    (files : Nat → Source m) (stages : List MixFile.Stage) :
    ExceptT String m {last // Replay scope prior stages last} :=
  match stages with
  | [] => throw "tally.mixers"
  | [s] => do
    let ⟨out,checked⟩ ← step scope s prior (files s.body.stage.toNat)
    return ⟨out,.last checked⟩
  | s :: t :: tail => do
    let ⟨middle,checked⟩ ← step scope s prior (files s.body.stage.toNat)
    let ⟨out,replayed⟩ ← walk scope (matrix middle) files (t::tail)
    return ⟨out,.more checked replayed⟩

/-- The same plan indexes both the signature chain and the algebraic check.
Trust in the scope and initial unit comes from the election replay. -/
def Accepted (a : Authorities.Block) (scope : ShuffleChain.Scope) (trackers : List Digest)
    (initial : Rows) (headers : List TallyLog.Row) (out : OpenRow.SuppliedStage) : Prop :=
  ∃ w, ∃ plan : MixFile.Plan a scope.code scope.unit trackers w headers,
    Replay scope initial plan.stages out

def verifyFrom [Monad m] (a : Authorities.Block) (scope : ShuffleChain.Scope)
    (trackers : List Digest) (initial : Rows) (headers : List TallyLog.Row) (files : Nat → Source m) :
    ExceptT String m {out // Accepted a scope trackers initial headers out} := do
  let first :: _ := initial | throw "tally.input"
  let w := (first.take 257).length
  let plan ← ofExcept (MixFile.prepare a scope.code scope.unit trackers w headers)
  unless (initial.take (trackers.length + 1)).length == trackers.length &&
      initial.all (fun r => (r.take (w+1)).length == w) do throw "tally.input"
  let ⟨out,ok⟩ ← walk scope initial files plan.stages
  return ⟨out,w,plan,ok⟩

structure Attachment where
  header : TallyLog.Row
  outputs : Array Bytes
  proof : Array ShuffleTransport.Chunk

/-- In-memory adapter for witnessed test records. Each file reader requires
an EOF read, which advances the common cursor to the next file's start. -/
private def pull {α} (xs : Array α) : StateM Nat (Option α) := fun i =>
  match xs[i]? with
  | none => (none,0)
  | some x => (some x,i+1)

private def source (raw : Array Attachment) (i : Nat) : Source (StateM Nat) :=
  match raw[i]? with
  | none => ⟨pure none,pure none⟩
  | some f => ⟨pull f.outputs,pull f.proof⟩

def verify (a : Authorities.Block) (scope : ShuffleChain.Scope)
    (trackers : List Digest) (initial : Rows) (raw : List Attachment) :
    Check OpenRow.SuppliedStage := do
  require ((raw.take 65).length ≤ 64) "tally.mixers"
  let ⟨out,_⟩ ← ((verifyFrom a scope trackers initial (raw.map (·.header))
    (source raw.toArray)).run.run 0).1
  return out

theorem verify_ok {a scope trackers initial raw out}
    (ok : verify a scope trackers initial raw = .ok out) :
    Accepted a scope trackers initial (raw.map (·.header)) out := by
  unfold verify at ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨result,evidence⟩,_,ok⟩ := Checked.bind_ok.mp ok
  exact (Checked.pure_ok.mp ok) ▸ evidence

end SafeVote.Format2.MixReplay
