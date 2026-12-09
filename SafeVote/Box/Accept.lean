import SafeVote.Box.Aggregate
import SafeVote.Box.Receipt

/-! # What an accepted recount establishes

`replay_iff` says which records the state machine accepts. `verified_recount`
is the single statement behind the answer "verified-recount". `batch_ok`
connects the bounded adapter to both. -/

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

/-- The three shapes of an accepted record, by the stage it ends in: keys and
    casts only, then one close, then one tally. -/
inductive Accepted (pin : Bytes) (wanted : Option Json) (header : Json) :
    List Json → Recount → Prop
  | opened {rows : List Json} {b : Board} {keys : List Bytes} {casts : List Admission} :
      Reached pin wanted header rows b keys casts →
      Accepted pin wanted header rows ⟨b, .rows⟩
  | closed {rows : List Json} {b : Board} {keys : List Bytes} {casts : List Admission}
      {signatures : Json} {sigs : List Signature} :
      Reached pin wanted header rows b keys casts →
      items signatures 4 signer = .ok sigs → b.complete = true →
      quorum b.e.witnesses b.close sigs = true →
      Accepted pin wanted header (rows ++ [closeRow signatures]) ⟨b, .sealedBoard⟩
  | tallied {rows : List Json} {b : Board} {keys : List Bytes} {casts : List Admission}
      {signatures shares counts : Json} {sigs : List Signature} {totals : List Nat} :
      Reached pin wanted header rows b keys casts →
      items signatures 4 signer = .ok sigs → b.complete = true →
      quorum b.e.witnesses b.close sigs = true →
      verifyTotals b shares counts = .ok totals →
      Accepted pin wanted header (rows ++ [closeRow signatures, tallyRow shares counts])
        ⟨b, .result totals⟩

/-- `replay` accepts exactly the records of those three shapes. In particular
    no key or cast follows the close, there is one close and at most one tally,
    and nothing follows the tally. -/
theorem replay_iff {pin : Bytes} {wanted : Option Json} {header : Json} {rows : List Json}
    {s : Recount} : replay pin wanted header rows = .ok s ↔ Accepted pin wanted header rows s := by
  constructor
  · intro h
    induction rows using snoc_induction generalizing s with
    | nil =>
      simp only [replay, List.foldlM_nil, bind_ok, pure_ok] at h
      obtain ⟨b0, hb0, rfl⟩ := h
      exact .opened (.start hb0)
    | snoc rows row ih =>
      rw [replay_append, bind_ok] at h
      obtain ⟨s₁, hs₁, hstep⟩ := h
      have hprev := ih hs₁
      cases step_ok.mp hstep with
      | key hb =>
        cases hprev with
        | opened hreach =>
          obtain ⟨k, hk, _⟩ := register_ok hb
          exact .opened (.register hreach hk hb)
      | cast hb =>
        cases hprev with
        | opened hreach =>
          obtain ⟨r, a, _, hr, ha, _⟩ := admit_ok hb
          exact .opened (.admit hreach hr ha hb)
      | close hsigs hc hq =>
        cases hprev with
        | opened hreach => exact .closed hreach hsigs hc hq
      | tally ht =>
        cases hprev with
        | closed hreach hsigs hc hq =>
          rw [List.append_assoc]
          exact .tallied hreach hsigs hc hq ht
  · intro h
    cases h with
    | opened hreach => exact reached_iff_replay.mp ⟨_, _, hreach⟩
    | closed hreach hsigs hc hq =>
      rw [replay_append, reached_iff_replay.mp ⟨_, _, hreach⟩]
      exact step_ok.mpr (.close hsigs hc hq)
    | @tallied rows b keys casts signatures shares counts sigs totals hreach hsigs hc hq ht =>
      have hclosed : replay pin wanted header (rows ++ [closeRow signatures]) =
          .ok ⟨b, .sealedBoard⟩ := by
        rw [replay_append, reached_iff_replay.mp ⟨_, _, hreach⟩]
        exact step_ok.mpr (.close hsigs hc hq)
      have hrows : rows ++ [closeRow signatures, tallyRow shares counts] =
          (rows ++ [closeRow signatures]) ++ [tallyRow shares counts] := by simp
      rw [hrows, replay_append, hclosed]
      exact step_ok.mpr (.tally ht)

/-- An accepted tally row carries exactly two shares, and they pass `verifyPair`. -/
theorem verifyTotals_ok {b : Board} {shares counts : Json} {totals : List Nat}
    (h : verifyTotals b shares counts = .ok totals) :
    ∃ first second, shares = .arr #[first, second] ∧
      verifyPair b first second counts = .ok totals := by
  unfold verifyTotals at h
  cases shares with
  | arr elems =>
    obtain ⟨l⟩ := elems
    match l, h with
    | [first, second], h => exact ⟨first, second, rfl, h⟩
    | [], h => cases h
    | [_], h => cases h
    | _ :: _ :: _ :: _, h => cases h
  | _ => cases h

/-- A "recount" summary exists only for a record that ended with a checked
    tally on a complete roll. The report repeats fields of the final board. -/
theorem summary_recount_ok {s : Recount} {out : Json} (h : summary s "recount" = .ok out) :
    ∃ totals, s.stage = .result totals ∧ s.board.complete = true ∧
      out = Json.mkObj [("electionPin", hex s.board.e.pin), ("close", hex s.board.close),
        ("admissions", toJson s.board.count), ("turnout", toJson s.board.effective.size),
        ("check", toJson "verified-recount"), ("totals", toJson totals),
        ("receipt", toJson s.board.status)] := by
  unfold summary at h
  simp only [bind_ok, require_ok] at h
  obtain ⟨_, hc, h⟩ := h
  split at h
  · rename_i heq _
    exact absurd heq (by decide)
  · rename_i heq _
    exact absurd heq (by decide)
  · rename_i totals _ hstage
    simp only [bind_ok, pure_ok] at h
    obtain ⟨_, rfl, rfl⟩ := h
    exact ⟨totals, hstage, hc, rfl⟩
  · simp only [bind_ok] at h
    obtain ⟨_, h, _⟩ := h
    exact absurd h throw_ne_ok

/-- What "verified-recount" means. If replaying a record ends in a tally and
    the recount summary succeeds, then all of the following hold.

    * The record is a header, key rows, cast rows, one close and one tally with
      two shares, in that order.
    * The header's configuration hashes to the supplied pin and is the election
      every check ran against.
    * The board was reached by registering exactly `keys` and admitting exactly
      `casts`, so every theorem about `Reached` applies. The roll is complete.
    * A witness quorum signed the close. The close hashes the pin, the number
      of admitted casts and the chain over every admitted receipt.
    * Two different guardians' shares were checked against the aggregate of
      this board. The totals satisfy the column relation and account for one
      selection per contest per voter with an effective ballot.
    * The report states that pin, that close, the number of admitted casts,
      the number of voters with an effective ballot, the totals and the
      receipt verdict. -/
theorem verified_recount {pin : Bytes} {wanted : Option Json} {header : Json}
    {rows : List Json} {s : Recount} {out : Json}
    (hreplay : replay pin wanted header rows = .ok s)
    (hsummary : summary s "recount" = .ok out) :
    ∃ (config : Json) (keyRows : List Json) (castRows : List (Json × Json))
      (signatures counts first second : Json) (keys : List Bytes) (casts : List Admission)
      (sigs : List Signature) (totals : List Nat) (i j : Nat) (xs ys : List Nat),
      header = .arr #[.str "sv-box-1", config] ∧
      rows = keyRows.map keyRow ++ castRows.map (fun c => castRow c.1 c.2) ++
        [closeRow signatures, tallyRow (.arr #[first, second]) counts] ∧
      election pin config = .ok s.board.e ∧ digest "config" config = pin ∧
      s.board.e.pin = pin ∧
      Reached pin wanted header (keyRows.map keyRow ++ castRows.map (fun c => castRow c.1 c.2))
        s.board keys casts ∧
      keys.length = s.board.e.eligible ∧
      items signatures 4 signer = .ok sigs ∧
      quorum s.board.e.witnesses s.board.close sigs = true ∧
      s.board.close = hash "close" (pin ++ word casts.length ++ casts.foldl
        (fun acc c => hash "link" (acc ++ c.ticket.message s.board.e)) (hash "start" pin)) ∧
      s.board.effective.size = (lastBallots keys casts).length ∧
      i ≠ j ∧ decryption s.board s.board.aggregate first = .ok (i, xs) ∧
      decryption s.board s.board.aggregate second = .ok (j, ys) ∧
      columnsOK (lastBallots keys casts).length (weight i j) (weight j i) s.board.aggregate
        xs ys totals = true ∧
      sumsOK (lastBallots keys casts).length s.board.e.widths totals = true ∧
      totals.sum = s.board.e.widths.length * (lastBallots keys casts).length ∧
      out = Json.mkObj [("electionPin", hex pin), ("close", hex s.board.close),
        ("admissions", toJson casts.length),
        ("turnout", toJson (lastBallots keys casts).length),
        ("check", toJson "verified-recount"), ("totals", toJson totals),
        ("receipt", toJson s.board.status)] := by
  obtain ⟨totals, hstage, hcomplete, rfl⟩ := summary_recount_ok hsummary
  have hacc := replay_iff.mp hreplay
  obtain ⟨b, stage⟩ := s
  have hstage : stage = .result totals := hstage
  subst hstage
  cases hacc with
  | @tallied rows' _ keys casts signatures shares counts sigs _ hreach hsigs hc hq ht =>
    obtain ⟨ks, cs, hrows, -, -, -⟩ := keys_then_casts hreach
    obtain ⟨config, hheader, he, hdigest, hpin⟩ := reached_election hreach
    obtain ⟨first, second, rfl, hpair⟩ := verifyTotals_ok ht
    obtain ⟨i, j, xs, ys, hij, hfirst, hsecond, hcols, hsums, htotal⟩ := checked_recount hpair
    have hturnout := turnout_eq hreach
    have hcount := (admissions_counted hreach).1
    rw [hturnout] at hcols hsums htotal
    subst hrows
    refine ⟨config, ks, cs, signatures, counts, first, second, keys, casts, sigs, totals, i, j,
      xs, ys, hheader, rfl, he, hdigest, hpin, hreach, (roll_complete hreach hc).1, hsigs, hq,
      ?_, hturnout, hij, hfirst, hsecond, hcols, hsums, htotal, ?_⟩
    · rw [Board.close, hpin, hcount, chain_head hreach]
    · show Json.mkObj [("electionPin", hex b.e.pin), ("close", hex b.close),
        ("admissions", toJson b.count), ("turnout", toJson b.effective.size),
        ("check", toJson "verified-recount"), ("totals", toJson totals),
        ("receipt", toJson b.status)] = _
      rw [hpin, hcount, hturnout]

/-! ## The bounded adapter -/

/-- `batch` reads an empty array as "no receipt requested". -/
def requestedReceipt (requested : Json) : Option Json :=
  match requested with
  | .arr #[] => none
  | _ => some requested

theorem requestedReceipt_cases (requested : Json) :
    (requested = .arr #[] ∧ requestedReceipt requested = none) ∨
      (requested ≠ .arr #[] ∧ requestedReceipt requested = some requested) := by
  cases requested with
  | arr elems =>
    obtain ⟨l⟩ := elems
    cases l with
    | nil => exact .inl ⟨rfl, rfl⟩
    | cons x xs => exact .inr ⟨fun h => (by cases h), rfl⟩
  | _ => exact .inr ⟨fun h => (by cases h), rfl⟩

private theorem forIn_step (rows : List Json) (s : Recount) :
    forIn rows s (fun row state => do
      let next ← step state row
      pure (ForInStep.yield next)) = rows.foldlM step s := by
  induction rows generalizing s with
  | nil => rfl
  | cons row rest ih =>
    rw [List.forIn_cons, List.foldlM_cons]
    cases step s row with
    | error e => rfl
    | ok next => exact ih next

private theorem batch_cons (pin requested header : Json) (rest : List Json) :
    batch pin (.arr #[requested, .arr (header :: rest).toArray]) = (do
      let p ← hex32 pin
      let b ← beginBoard p (requestedReceipt requested) header
      let s ← forIn (header :: rest).toArray[1...*] ({ board := b } : Recount)
        (fun row state => do
          let next ← step state row
          pure (ForInStep.yield next))
      summary s "recount") := rfl

/-- On a request of the right shape the bounded adapter is `replay` followed by
    `summary`, errors included. -/
theorem batch_eq (pin requested header : Json) (rows : List Json) :
    batch pin (.arr #[requested, .arr (header :: rows).toArray]) = (do
      let p ← hex32 pin
      let s ← replay p (requestedReceipt requested) header rows
      summary s "recount") := by
  rw [batch_cons]
  cases hex32 pin with
  | error e => rfl
  | ok p =>
    show (beginBoard p (requestedReceipt requested) header >>= fun b =>
      forIn (header :: rows).toArray[1...*] ({ board := b } : Recount) (fun row state => do
        let next ← step state row
        pure (ForInStep.yield next)) >>= fun s => summary s "recount") =
      ((beginBoard p (requestedReceipt requested) header >>= fun b =>
        rows.foldlM step { board := b }) >>= fun s => summary s "recount")
    cases beginBoard p (requestedReceipt requested) header with
    | error e => rfl
    | ok b =>
      have hloop : forIn (m := Check) (header :: rows).toArray[1...*] ({ board := b } : Recount)
          (fun row state => do
            let next ← step state row
            pure (ForInStep.yield next)) = rows.foldlM step { board := b } := by
        rw [Subarray.forIn_eq_forIn_toList, Array.toList_mkSlice_rci]
        exact forIn_step rows _
      exact congrArg (fun x => x >>= fun s => summary s "recount") hloop

/-- The bounded adapter accepts only what `replay` and `summary` accept: the
    first row is the header and the remaining rows go through `step` in order. -/
theorem batch_ok {pin body out : Json} (h : batch pin body = .ok out) :
    ∃ requested header rows p s, body = .arr #[requested, .arr (header :: rows).toArray] ∧
      hex32 pin = .ok p ∧ replay p (requestedReceipt requested) header rows = .ok s ∧
      summary s "recount" = .ok out := by
  cases body with
  | arr elems =>
    obtain ⟨l⟩ := elems
    match l, h with
    | [requested, tail], h =>
      cases tail with
      | arr rows =>
        obtain ⟨rl⟩ := rows
        cases rl with
        | nil => cases h
        | cons header rest =>
          have h := (batch_cons pin requested header rest).symm.trans h
          simp only [bind_ok] at h
          obtain ⟨p, hp, b, hb, s, hloop, hsum⟩ := h
          rw [Subarray.forIn_eq_forIn_toList, Array.toList_mkSlice_rci] at hloop
          have hfold : rest.foldlM step ⟨b, .rows⟩ = .ok s := by
            rw [← forIn_step]
            exact hloop
          refine ⟨requested, header, rest, p, s, rfl, hp, ?_, hsum⟩
          simp only [replay, bind_ok]
          exact ⟨b, hb, hfold⟩
      | _ => cases h
    | [], h => cases h
    | [_], h => cases h
    | _ :: _ :: _ :: _, h => cases h
  | _ => cases h

end SafeVote.Box
