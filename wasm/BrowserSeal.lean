import SafeVote.Box.Seal

/-- The host passes a private, local request by value. Return the same bounded
    success or refusal envelope as the other `safevote-1` operations. -/
@[export sv_seal]
def sealBytes (input : ByteArray) : String :=
  SafeVote.Box.Seal.sealResponse input
