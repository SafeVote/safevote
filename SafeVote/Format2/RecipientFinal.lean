import SafeVote.Format2.Ceremony
import SafeVote.Format2.RecipientShares

/-! # Final statement for a synthetic guardian

The caller supplies a reviewed guardian record, its own verified commitment,
the checked incoming batch and a candidate aggregate scalar. Only the public
statement leaves this module. The test opener and variable-time arithmetic
are unsuitable for real private keys. This check issues no signature. -/
namespace SafeVote.Format2.RecipientFinal
open Profile

variable {caps : Definition.Caps} {pin : Digest} {raw : Bytes} {j : UInt64}
    {re : CeremonyCommit.Evidence} {deliveries : List RecipientShares.Delivery}
    {opener : OpenedShare.Opener}

/-- Select the public statement IDs in the same order as the private batch. -/
def incoming (x : Ceremony.Exchange) (n j : Nat) : List (Digest × Digest) :=
  ((CeremonyPairs.pairs n).zip x.shares).filterMap fun ((sender, toIndex), id) =>
    if toIndex == j then
      x.commits[sender - 1]?.map fun commit => (commit, id)
    else none

structure Ready (d : Definition.Checked caps .test pin raw)
    {recipient : CeremonyCommit.Checked 1 pin d.election.authorities j re}
    (batch : RecipientShares.Checked recipient deliveries opener)
    (approved : Digest) (rows : Ceremony.Rows) (budget : Ceremony.Budget)
    (combined : Bytes) where
  private mk ::
  exchange : Ceremony.Exchange
  body : CeremonyFinal.Body
  replayed : Ceremony.checkExchange d budget recipient.valid rows = .ok exchange
  reviewed : exchange.guardianRecord pin = approved
  own : exchange.commits[j.toNat - 1]? = some batch.recipientId
  matchesBatch : incoming exchange d.election.authorities.guardians.length j.toNat =
    batch.receipts.map (fun r => (r.commitId, r.shareId))
  index : body.index = j
  record : body.guardianRecord = approved
  joint : body.jointKey.val = exchange.keys.jointBytes
  share : exchange.keys.shareBytes[j.toNat - 1]? = some body.shareKey.val
  canonical : GuardianProof.validScalar combined = true
  held : point (power g (num combined)) = body.shareKey.val
  unsigned : body.signature.val = .empty

def prepare (d : Definition.Checked caps .test pin raw)
    {recipient : CeremonyCommit.Checked 1 pin d.election.authorities j re}
    (batch : RecipientShares.Checked recipient deliveries opener)
    (approved : Digest) (rows : Ceremony.Rows) (budget : Ceremony.Budget)
    (combined : Bytes) : Check (Ready d batch approved rows budget combined) := do
  if canonical : GuardianProof.validScalar combined = true then
    match replayed : Ceremony.checkExchange d budget recipient.valid rows with
    | .error code => throw code
    | .ok x =>
      if bound : x.guardianRecord pin = approved ∧
          x.commits[j.toNat - 1]? = some batch.recipientId ∧
          incoming x d.election.authorities.guardians.length j.toNat =
            batch.receipts.map (fun r => (r.commitId, r.shareId)) then
        match found : x.keys.shareBytes[j.toNat - 1]? with
        | none => throw "ceremony.incomplete"
        | some key =>
          if width : key.size ≤ headerLimit ∧ x.keys.jointBytes.size ≤ headerLimit then
            if held : point (power g (num combined)) = key then
              let body : CeremonyFinal.Body :=
                ⟨j, approved, ⟨key,width.1⟩, ⟨x.keys.jointBytes,width.2⟩, ⟨.empty,by decide⟩⟩
              return ⟨x, body, replayed, bound.1, bound.2.1, bound.2.2,
                rfl, rfl, rfl, found, canonical, held, rfl⟩
            else throw "ceremony.share"
          else throw "suite.element"
      else throw "ceremony.incomplete"
  else throw "ceremony.share"

variable {d : Definition.Checked caps .test pin raw}
    {recipient : CeremonyCommit.Checked 1 pin d.election.authorities j re}
    {batch : RecipientShares.Checked recipient deliveries opener}
    {approved : Digest} {rows : Ceremony.Rows} {budget : Ceremony.Budget} {combined : Bytes}

def Ready.message (c : Ready d batch approved rows budget combined) : Bytes :=
  CeremonyFinal.signingInput 1 (ElectionContext.definition pin) c.body

theorem Ready.deliveries_bound (c : Ready d batch approved rows budget combined) :
    c.exchange.commits[j.toNat - 1]? = some re.entry.id ∧
    incoming c.exchange d.election.authorities.guardians.length j.toNat =
      deliveries.map (fun x => (x.commit.entry.id, x.share.entry.id)) :=
  ⟨c.own.trans (congrArg some batch.recipientBound), c.matchesBatch.trans batch.identifiers⟩

end SafeVote.Format2.RecipientFinal
