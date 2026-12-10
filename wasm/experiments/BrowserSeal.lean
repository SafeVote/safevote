import SafeVote.Box.Seal
import SafeVote.Box.FixedBase
import SafeVote.Box.Comb

/- Disposable synthetic benchmark only. Keep the production adapter independent
   of the experiment, including the public tables and their initialization. -/
open SafeVote SafeVote.Box

@[export sv_seal]
def sealBytes (input : ByteArray) : String :=
  Wire.render (Seal.requestUsing FixedBase.bases input)

theorem sealBytes_eq : sealBytes = Seal.sealResponse := by
  funext input
  rw [sealBytes, Seal.requestUsing_eq]
  rfl
