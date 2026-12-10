import SafeVote.Box.Stream

/-! # Browser adapter for the sv-box-1 recount

Pass the independently obtained election pin, and the original NDJSON including
its final LF. With a receipt, prepend the private receipt as one complete line
before the header, exactly as for the CLI's recount-with-receipt mode. Only
the public lines enter the hash chain. -/

namespace SafeVote.Browser

/-- C holds one opaque reader between calls. Only Lean inspects its contents. -/
abbrev State := Except String Box.Reader

@[export sv_stream_start]
def start (pin : String) (withReceipt : Bool) : State :=
  Box.Reader.start (if withReceipt then "recount-with-receipt" else "recount") pin none

@[export sv_stream_feed]
def feed (state : State) (chunk : ByteArray) : State :=
  state.bind (·.feed chunk)

@[export sv_stream_failed]
def failed (state : State) : Bool :=
  match state with
  | .error _ => true
  | .ok _ => false

/-- Both modes finish with the same summary. The reader tracks the receipt. -/
@[export sv_stream_finish]
def finish (state : State) : String :=
  Wire.render (state.bind (·.finish "recount"))

end SafeVote.Browser
