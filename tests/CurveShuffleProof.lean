import SafeVote.Format2.CurveShuffleProof

/-! Canonical one-row, one-column shuffle proof bodies for both suite readers. -/
open SafeVote SafeVote.Format2 SafeVote.Profile ShuffleProof

private def oneCell (commitment response : Bytes) : Body :=
  ⟨[commitment], [commitment], response, response, response, response,
    [response], [response], [response]⟩

private def refused (label : String) (result : Check Body) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"{label} was accepted")
  | .error why => unless why == "proof.shuffle" do throw (IO.userError s!"{label} returned {why}")

def main : IO Unit := do
  let identity := zeros 49
  let body := oneCell identity (zeros 48)
  let raw := encode body
  let accepted ← IO.ofExcept (readCurve 1 1 raw)
  unless encode accepted == raw do throw (IO.userError "curve body failed to round-trip")

  let parse := fun b => readCurve 1 1 (encode b)
  refused "scalar equal to curve order" (parse {body with challenge := fixed 48 P384.suite.q})
  refused "invalid compressed point tag" (parse {body with chain := [identity.set! 0 4]})
  refused "wrong point width" (parse {body with permutation := [zeros 48]})
  refused "wrong scalar width" (parse {body with columns := [zeros 32]})
  refused "missing link" (parse {body with links := []})
  refused "trailing byte" (readCurve 1 1 (raw.push 0))
  refused "curve body under integer suite" (read 1 1 raw)

  let integer := encode (oneCell (point 1) (scalar 0))
  let integerBody ← IO.ofExcept (read 1 1 integer)
  unless encode integerBody == integer do throw (IO.userError "integer body failed to round-trip")
  refused "integer body under curve suite" (readCurve 1 1 integer)
