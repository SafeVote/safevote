import SafeVote.Format2.BallotHeader
import Lean.Data.Json

namespace SafeVote.Format2.ObserverNotice
open Lean (Json toJson)

/-- Exact downloadable notice and exact notice text inside an office approval. -/
def text (pin code : Digest) (identity source trustCode : String) : String :=
  (Json.mkObj [("definition", toJson (Hash.Sha256.Hex.encode pin.val)),
    ("election", toJson (Hash.Sha256.Hex.encode code.val)),
    ("format", toJson "safevote-observer-notice-v1"), ("identity", toJson identity),
    ("mode", toJson "test"), ("observerCode", toJson trustCode), ("source", toJson source)]).compress ++ "\n"

end SafeVote.Format2.ObserverNotice
