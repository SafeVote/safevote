import SafeVote.Format2.PacketReader
import SafeVote.Format2.DefinitionWire
import SafeVote.Format2.Attachments

/-! # SVA1 public evidence for indexed pre-close admission

A single SVD1 history supplies all entries and the common checkpoint.
Only replacement bodies use explicit positions. Ballot evidence follows
the exact order of the public headers. -/
namespace SafeVote.Format2.AdmissionWire
open Profile PacketReader

structure Input where
  rules : DefinitionWire.Input
  rows : List RollPrefix.Row
  roll : List (Bytes × Bytes)
  ballots : List LockedLog.Earlier

private def parse : Reader Input := do
  unless (← number) == 0x53564131 do throw "invalid-wire"
  let leaves ← count 64
  let replacements ← count 256
  let ballots ← count 256
  let rules ← liftM (DefinitionWire.read (← frame DefinitionWire.maxBytes))
  unless rules.entries.length ≤ 256 do throw "limits.exceeded"
  let roll ← many leaves (do return (← frame headerLimit, ← frame headerLimit))
  let changes ← many replacements (do return (← number, ← frame headerLimit, ← frame headerLimit))
  let evidence ← many ballots ballot
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  let rows ← liftM (Attachments.attach rules.entries changes)
  return ⟨rules, rows, roll, evidence⟩

def read (input : Bytes) : Check Input := do
  require (input.size ≤ DefinitionWire.maxBytes) "limits.exceeded"
  return (← parse.run {input, remaining := DefinitionWire.maxBytes}).1

end SafeVote.Format2.AdmissionWire
