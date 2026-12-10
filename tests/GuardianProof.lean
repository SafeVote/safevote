import SafeVote.Format2.GuardianProof
import SafeVote.Format2.ElectionContext

/-! Public synthetic §9.2 vector. Python pow and hashlib on the group of
    examples/eg-context.json gave the challenge and v_j = u_j − c a_j mod q.
    The reference encoded the transcript with literal CBOR headers, including
    0x1818 for index 24 and 0x590681 for the opaque transport bytes. -/
open SafeVote.Format2 SafeVote.Format2.GuardianProof SafeVote.Profile

private def repeatByte (size : Nat) (x : UInt8) : Bytes := ⟨Array.replicate size x⟩

private def sample (x : UInt8) : Digest :=
  ⟨repeatByte 32 x, by simp [repeatByte, ByteArray.size]⟩

private def refused {α} (result : Check α) (reason : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {reason}")
  | .error e => unless e == reason do throw (IO.userError s!"expected {reason}, got {e}")

def main : IO Unit := do
  let hd := ElectionContext.definition (sample 0x11)
  let transport := repeatByte 1665 0xa5
  let cs := [7,0,13].map fun a => point (power g a)
  let us := [17,19,23].map fun u => point (power g u)
  let c := scalar 0x3c583ad3e6ce4e84a20093626330f63368ed7dc6cf97e4e7b1dfa8528b0e1384
  let vs := [scalar 0x59966434b05bda5f91fbf84f49a9449821818f9052d8bdaa22e265be329d75fb,
    scalar 19, scalar 0xef85033d47860343c5f88400f6837f63abf09ce77549603bf7a473cef048ff6f]
  let preimage := input hd 24 cs transport us
  unless preimage.size == 4810 && sha preimage == c && rebuild cs c vs == us do
    throw (IO.userError "guardian transcript differs from the independent vector")
  let .ok _ := verify hd 25 3 24 cs transport c vs
    | throw (IO.userError "valid coefficient proof refused")
  refused (verify (sample 1) 25 3 24 cs transport c vs) "proof.guardian"
  refused (verify hd 25 3 25 cs transport c vs) "proof.guardian"
  refused (verify hd 25 3 24 cs.reverse transport c vs.reverse) "proof.guardian"
  refused (verify hd 25 3 24 cs (transport.set! 1664 0) c vs) "proof.guardian"
  refused (verify hd 25 3 24 cs transport (scalar 0) vs) "proof.guardian"
  for i in [0:3] do
    refused (verify hd 25 3 24 cs transport c (vs.set i (scalar 0))) "proof.guardian"
    refused (verify hd 25 3 24 (cs.set i (point g)) transport c vs) "proof.guardian"
  for i in [0,26] do
    refused (verify hd 25 3 i cs transport c vs) "ceremony.incomplete"
  for k in [1,26] do
    refused (verify hd 25 k 24 cs transport c vs) "definition.invalid"
  for bad in [transport.push 0, transport.extract 1 1665] do
    refused (verify hd 25 3 24 cs bad c vs) "encoding.shape"
  for bad in [cs.take 2, cs ++ [point g]] do
    refused (verify hd 25 3 24 bad transport c vs) "proof.guardian"
  for bad in [vs.take 2, vs ++ [scalar 0]] do
    refused (verify hd 25 3 24 cs transport c bad) "proof.guardian"
  for bad in [point 0, point p, point (p - 1), zeros 511, zeros 1 ++ point g] do
    refused (verify hd 25 3 24 (cs.set 2 bad) transport c vs) "suite.element"
  for bad in [scalar q, zeros 31, zeros 1 ++ c] do
    refused (verify hd 25 3 24 cs transport bad vs) "suite.element"
    refused (verify hd 25 3 24 cs transport c (vs.set 2 bad)) "suite.element"
  IO.println "Integer guardian proof matched the independent transcript and rejected substitutions."
