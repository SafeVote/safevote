import SafeVote.Profile.Wire
import SafeVote.Box.Verifier

/-! Pure checks for the public-revision protocol. All clocks and secret operations
    live in the host. Hashes of JSON cover compact arrays of canonical ASCII strings. -/
namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

def hash (label : String) (payload : Bytes) :=
  sha (("SafeVote/box-1/" ++ label).toUTF8.push 0 ++ payload)

def digest (label : String) (j : Json) := hash label j.compress.toUTF8

def uint (j : Json) : Check Nat := do
  let n ← decimal j
  require (n < 2^32) "range-limit"
  return n

structure Election where
  pin : Bytes
  widths : List Nat
  start : Nat
  stop : Nat
  eligible : Nat
  roll : Bytes
  key : Nat
  slope : Nat
  intake : Bytes
  witnesses : List Bytes
  transport : List Bytes

def Election.shareKey (e : Election) (i : Nat) := mul e.key (power e.slope i)

private def label (j : Json) : Check String := do
  let some s := String.fromUTF8? (← hexBytes j) | throw "invalid-label"
  require (!s.isEmpty && s.trimAscii.toString == s &&
    s.toList.all (fun c => 32 ≤ c.toNat && c.toNat ≤ 126)) "invalid-label"
  return s

private def contest : Json → Check (String × Nat)
  | .arr #[name,opts] => do
    let names ← items opts 31 label
    require (names.length ≥ 2 && decide ("Leave blank" :: names).Nodup) "invalid-options"
    return (← label name, names.length + 1)
  | _ => .error "invalid-contest"

private def coefficient (epoch : Bytes) (i j : Nat) : Json → Check Nat
  | .arr #[value,proof] => do
    let x ← groupPoint value
    let s ← response proof
    require (x != 1 && PublicProof.publicMember x && s.valid) "invalid-coefficient"
    let r := PublicProof.product g x s
    require (s.c == num (hash "knowledge" (epoch ++ word i ++ word j ++ point x ++ point r)) % q)
      "invalid-knowledge-proof"
    return x
  | _ => .error "invalid-coefficient"

def election (expected : Bytes) (config : Json) : Check Election := do
  let .arr #[epoch,title,cs,t0,t1,n,roll,gs,key,ws] := config | throw "invalid-election"
  let pin := digest "config" config
  require (pin == expected) "election-pin-mismatch"
  let epoch ← hex32 epoch
  let _ ← label title
  let contests ← items cs 16 contest
  let widths := contests.map Prod.snd
  require (!widths.isEmpty && widths.sum ≤ 128 && decide (contests.map Prod.fst).Nodup) "invalid-contests"
  let start ← uint t0
  let stop ← uint t1
  let eligible ← uint n
  require (start < stop && 0 < eligible) "invalid-election-bounds"
  let intake ← rsa key
  let witnesses ← items ws 4 rsa
  let keys := intake :: witnesses
  require (witnesses.length == 4 && keys.all rsaKey && decide keys.Nodup) "invalid-election-keys"
  let .arr guardians := gs | throw "invalid-guardians"
  require (guardians.size == 3) "invalid-guardians"
  let mut a := 1
  let mut b := 1
  let mut seen := []
  let mut transport := []
  for guardian in guardians, i in [1:4] do
    let .arr #[k,l,delivery] := guardian | throw "invalid-guardians"
    transport := (← rsa delivery) :: transport
    let x ← coefficient epoch i 0 k
    let y ← coefficient epoch i 1 l
    a := mul a x
    b := mul b y
    seen := x :: y :: seen
  require (transport.all rsaKey && decide (keys ++ transport).Nodup) "invalid-transport-keys"
  let e : Election := ⟨pin, widths, start, stop, eligible, ← hex32 roll, a, b, intake, witnesses, transport⟩
  require (decide seen.Nodup && a != 1 && b != 1 && [1,2,3].all (fun i => e.shareKey i != 1))
    "degenerate-election-key"
  return e

def fromTrust : Json → Check Election
  | .arr #[pin,c] => do election (← hex32 pin) c
  | _ => .error "invalid-trust"

def product (xs : List Cipher) := xs.foldl Cipher.times ⟨1,1⟩

private def checkContest (e : Election) (checker : PublicProof.Verifier e.key)
    (scope : Bytes) (width : Nat) : Json → Check (List Cipher)
  | .arr #[encoded,proof] => do
    let bits ← items encoded width ballot
    require (bits.length == width) "wrong-contest-size"
    for b in bits, i in [:width] do
      require (checker.verify (hash "selection" (scope ++ word i)) b) "invalid-selection-proof"
    let votes := bits.map Ballot.ct
    let ct := product votes
    let s ← response proof
    require s.valid "invalid-contest-proof"
    let t := PublicProof.commitments g e.key ct.a (mul ct.b (power g (q-1))) s
    require (s.c == num (hash "one" (scope ++ digest "vector" encoded ++ t)) % q)
      "invalid-contest-proof"
    return votes
  | _ => .error "invalid-contest"

structure Envelope where
  voter : Nat
  revision : Nat
  tracker : Bytes
  votes : List Cipher

/-- Selection and contest proofs shared by the local draft check and signed
    envelopes. Bind the proofs to the original election, voter, revision and
    contest index. No draft check establishes authorization to cast. -/
def checkContests (e : Election) (key : Bytes) (version : Nat) (cs : Array Json) :
    Check (List Cipher) := do
  require (version > 0 && cs.size == e.widths.length) "invalid-ballot-shape"
  let checker := PublicProof.verifier e.key
  let scope := e.pin ++ key ++ word version
  let mut votes := #[]
  for c in cs, width in e.widths, i in [:cs.size] do
    votes := votes ++ (← checkContest e checker (scope ++ word i) width c).toArray
  return votes.toList

def envelope (e : Election) (j : Json) : Check Envelope := do
  let .arr #[body,sig] := j | throw "invalid-envelope"
  let .arr #[voter,rev,.arr cs] := body | throw "invalid-envelope"
  let key ← rsa voter
  let version ← uint rev
  require (version > 0 && cs.size == e.widths.length) "invalid-ballot-shape"
  let tracker := hash "cast" (e.pin ++ body.compress.toUTF8)
  require (signatureOK key tracker (← rsa sig)) "invalid-voter-signature"
  return ⟨num key, version, tracker, ← checkContests e key version cs⟩

structure Ticket where
  position : Nat
  time : Nat
  tracker : Bytes

def Ticket.message (t : Ticket) (e : Election) :=
  hash "accepted" (e.pin ++ word t.position ++ word t.time ++ t.tracker)

def ticket (e : Election) : Json → Check Ticket
  | .arr #[pin,slot,time,tracker,signature] => do
    let r : Ticket := ⟨← uint slot, ← uint time, ← hex32 tracker⟩
    require (e.pin == (← hex32 pin) && e.start ≤ r.time && r.time < e.stop &&
      signatureOK e.intake (r.message e) (← rsa signature)) "invalid-receipt"
    return r
  | _ => .error "invalid-receipt"

def run (op : String) (trust body : Json) : Check Json := do
  let e ← fromTrust trust
  let fields ← match op with
    | "box-config" => do
      let .arr #[] := body | throw "invalid-wire"
      pure [("key", groupJson e.key), ("slope", groupJson e.slope)]
    | "box-envelope" => do
      let b ← envelope e body
      pure [("tracker", hex b.tracker), ("revision", toJson b.revision)]
    | "box-receipt" => do
      let r ← ticket e body
      pure [("tracker", hex r.tracker), ("position", toJson r.position)]
    | _ => throw "unknown-operation"
  return Json.mkObj ([("check",toJson op), ("electionPin",hex e.pin)] ++ fields)

/-! ## What the checks above accept

The statements below unfold the executable definitions. They say what a
successful result implies and add no check of their own. -/

theorem bind_ok {α β : Type} {x : Check α} {f : α → Check β} {b : β} :
    (x >>= f) = .ok b ↔ ∃ a, x = .ok a ∧ f a = .ok b := by
  cases x <;> simp [bind, Except.bind]

theorem require_ok {c : Bool} {reason : String} {u : Unit} :
    require c reason = .ok u ↔ c = true := by
  unfold require
  split <;> simp_all

theorem pure_ok {α : Type} {a b : α} : (pure a : Check α) = .ok b ↔ a = b := by
  simp [pure, Except.pure]

theorem throw_ne_ok {α : Type} {reason : String} {a : α} : (throw reason : Check α) ≠ .ok a :=
  fun h => nomatch h

/-- Loop rule for `for … in` over a list inside `Check`. -/
theorem forIn_ok {α β : Type} {f : α → β → Check (ForInStep β)} {inv : List α → β → Prop}
    {post : β → Prop}
    (step : ∀ a rest b r, inv (a :: rest) b → f a b = .ok r →
      match r with
      | .yield b' => inv rest b'
      | .done b' => post b')
    (stop : ∀ b, inv [] b → post b) :
    ∀ (l : List α) (b out : β), inv l b → forIn l b f = .ok out → post out := by
  intro l
  induction l with
  | nil =>
    intro b out hb h
    rw [List.forIn_nil, pure_ok] at h
    exact h ▸ stop b hb
  | cons a rest ih =>
    intro b out hb h
    rw [List.forIn_cons, bind_ok] at h
    obtain ⟨r, hr, h⟩ := h
    have := step a rest b r hb hr
    cases r with
    | done b' => rw [pure_ok] at h; exact h ▸ this
    | yield b' => exact ih b' out this h

theorem lit2 {α : Type} {xs : Array α} (h : xs.size = 2) : ∃ a b, xs = #[a, b] := by
  obtain ⟨l⟩ := xs
  match l, h with
  | [a, b], _ => exact ⟨a, b, rfl⟩

theorem lit3 {α : Type} {xs : Array α} (h : xs.size = 3) : ∃ a b c, xs = #[a, b, c] := by
  obtain ⟨l⟩ := xs
  match l, h with
  | [a, b, c], _ => exact ⟨a, b, c, rfl⟩

private theorem lit5 {α : Type} {xs : Array α} (h : xs.size = 5) :
    ∃ a b c d e, xs = #[a, b, c, d, e] := by
  obtain ⟨l⟩ := xs
  match l, h with
  | [a, b, c, d, e], _ => exact ⟨a, b, c, d, e, rfl⟩

private theorem lit10 {α : Type} {xs : Array α} (h : xs.size = 10) :
    ∃ a b c d e f g h i j, xs = #[a, b, c, d, e, f, g, h, i, j] := by
  obtain ⟨l⟩ := xs
  match l, h with
  | [a, b, c, d, e, f, g, h, i, j], _ => exact ⟨a, b, c, d, e, f, g, h, i, j, rfl⟩

theorem uint_lt {j : Json} {n : Nat} (h : uint j = .ok n) : n < 2^32 := by
  unfold uint at h
  simp only [bind_ok, require_ok, pure_ok, decide_eq_true_eq] at h
  obtain ⟨m, _, _, hm, rfl⟩ := h
  exact hm

theorem hex32_size {j : Json} {b : ByteArray} (h : hex32 j = .ok b) : b.size = 32 := by
  unfold hex32 at h
  simp only [bind_ok] at h
  obtain ⟨bytes, _, h⟩ := h
  split at h
  · simp only [bind_ok] at h
    obtain ⟨_, h, _⟩ := h
    exact absurd h throw_ne_ok
  · rename_i hs
    rw [pure_ok] at h
    subst h
    simpa using hs

theorem rsa_size {j : Json} {b : Bytes} (h : rsa j = .ok b) : b.size = 256 := by
  unfold rsa at h
  simp only [bind_ok] at h
  obtain ⟨bytes, _, h⟩ := h
  split at h
  · simp only [bind_ok] at h
    obtain ⟨_, h, _⟩ := h
    exact absurd h throw_ne_ok
  · rename_i hs
    rw [pure_ok] at h
    subst h
    simpa using hs

/-- A match on a two-element array either binds both elements or falls through. -/
private theorem pair_elim {α : Sort u} {P : α → Prop} (j : Json) (hit : Json → Json → α)
    (miss : Json → α) (onHit : ∀ a b, j = .arr #[a, b] → P (hit a b)) (onMiss : P (miss j)) :
    P (contest.match_1 (fun _ => α) j hit miss) := by
  cases j with
  | arr elems =>
    by_cases hs : elems.size = 2
    · obtain ⟨a, b, rfl⟩ := lit2 hs
      exact onHit a b rfl
    · have : contest.match_1 (fun _ => α) (.arr elems) hit miss = miss (.arr elems) := by
        delta contest.match_1
        exact dite_eq_right hs
      rw [this]
      exact onMiss
  | _ => exact onMiss

private theorem body_elim {α : Sort u} {P : α → Prop} (j : Json)
    (hit : Json → Json → Array Json → α) (miss : Json → α)
    (onHit : ∀ voter rev cs, j = .arr #[voter, rev, .arr cs] → P (hit voter rev cs))
    (onMiss : P (miss j)) : P (envelope.match_1 (fun _ => α) j hit miss) := by
  cases j with
  | arr elems =>
    by_cases hs : elems.size = 3
    · obtain ⟨a, b, c, rfl⟩ := lit3 hs
      cases c with
      | arr cs => exact onHit a b cs rfl
      | _ => exact onMiss
    · have : envelope.match_1 (fun _ => α) (.arr elems) hit miss = miss (.arr elems) := by
        delta envelope.match_1
        exact dite_eq_right hs
      rw [this]
      exact onMiss
  | _ => exact onMiss

private theorem ticket_elim {α : Sort u} {P : α → Prop} (j : Json)
    (hit : Json → Json → Json → Json → Json → α) (miss : Json → α)
    (onHit : ∀ a b c d f, j = .arr #[a, b, c, d, f] → P (hit a b c d f)) (onMiss : P (miss j)) :
    P (ticket.match_1 (fun _ => α) j hit miss) := by
  cases j with
  | arr elems =>
    by_cases hs : elems.size = 5
    · obtain ⟨a, b, c, d, f, rfl⟩ := lit5 hs
      exact onHit a b c d f rfl
    · have : ticket.match_1 (fun _ => α) (.arr elems) hit miss = miss (.arr elems) := by
        delta ticket.match_1
        exact dite_eq_right hs
      rw [this]
      exact onMiss
  | _ => exact onMiss

private theorem config_elim {α : Sort u} {P : α → Prop} (j : Json)
    (hit : Json → Json → Json → Json → Json → Json → Json → Json → Json → Json → α)
    (miss : Json → α)
    (onHit : ∀ a b c d e f g h i k, j = .arr #[a, b, c, d, e, f, g, h, i, k] →
      P (hit a b c d e f g h i k))
    (onMiss : P (miss j)) : P (election.match_7 (fun _ => α) j hit miss) := by
  cases j with
  | arr elems =>
    by_cases hs : elems.size = 10
    · obtain ⟨a, b, c, d, e, f, g, h, i, k, rfl⟩ := lit10 hs
      exact onHit a b c d e f g h i k rfl
    · have : election.match_7 (fun _ => α) (.arr elems) hit miss = miss (.arr elems) := by
        delta election.match_7
        exact dite_eq_right hs
      rw [this]
      exact onMiss
  | _ => exact onMiss

/-- An accepted ticket is a five-element row whose fields decode to the ticket,
    names this election, lies in the voting window and carries a valid intake
    signature on its own message. -/
theorem ticket_ok {e : Election} {j : Json} {r : Ticket} (h : ticket e j = .ok r) :
    ∃ pin slot time tracker signature sig, j = .arr #[pin, slot, time, tracker, signature] ∧
      uint slot = .ok r.position ∧ uint time = .ok r.time ∧ hex32 tracker = .ok r.tracker ∧
      hex32 pin = .ok e.pin ∧ e.start ≤ r.time ∧ r.time < e.stop ∧
      rsa signature = .ok sig ∧ signatureOK e.intake (r.message e) sig = true := by
  revert h
  unfold ticket
  refine ticket_elim (α := Check Ticket) (P := fun res => res = .ok r → _) j _ _ ?_
    (fun h => nomatch h)
  intro pin slot time tracker signature hj h
  simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq] at h
  obtain ⟨p, hp, t, ht, tr, htr, pn, hpn, sg, hsg, _, ⟨⟨⟨h1, h2⟩, h3⟩, h4⟩, rfl⟩ := h
  exact ⟨pin, slot, time, tracker, signature, sg, hj, hp, ht, htr, h1 ▸ hpn, h2, h3, hsg, h4⟩

private theorem checkContest_length {e : Election} {scope : Bytes} {width : Nat} {j : Json}
    {checker : PublicProof.Verifier e.key} {votes : List Cipher}
    (h : checkContest e checker scope width j = .ok votes) :
    votes.length = width := by
  revert h
  unfold checkContest
  refine pair_elim (α := Check (List Cipher)) (P := fun res => res = .ok votes → _) j _ _ ?_
    (fun h => nomatch h)
  intro encoded proof _ h
  simp only [bind_ok, require_ok, pure_ok, beq_iff_eq] at h
  obtain ⟨bits, _, _, hlen, _, _, _, _, _, _, _, _, rfl⟩ := h
  simpa using hlen

/-- An accepted envelope is `[[voter, revision, contests], signature]`. The voter
    key signed the tracker, the revision is positive and there is exactly one
    ciphertext per tally column. The selection and contest proofs are checked by
    the executable code and are not restated here. -/
theorem envelope_ok {e : Election} {j : Json} {a : Envelope} (h : envelope e j = .ok a) :
    ∃ voter rev cs sig key signature, j = .arr #[.arr #[voter, rev, .arr cs], sig] ∧
      rsa voter = .ok key ∧ a.voter = num key ∧ uint rev = .ok a.revision ∧ 0 < a.revision ∧
      a.tracker = hash "cast" (e.pin ++ (Json.arr #[voter, rev, .arr cs]).compress.toUTF8) ∧
      rsa sig = .ok signature ∧ signatureOK key a.tracker signature = true ∧
      a.votes.length = e.widths.sum := by
  revert h
  unfold envelope
  refine pair_elim (α := Check Envelope) (P := fun res => res = .ok a → _) j _ _ ?_
    (fun h => absurd h throw_ne_ok)
  intro body sig hj
  refine body_elim (α := Check Envelope) (P := fun res => res = .ok a → _) body _ _ ?_
    (fun h => absurd h throw_ne_ok)
  intro voter rev cs hbody h
  subst hbody
  simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq] at h
  obtain ⟨key, hkey, version, hver, _, ⟨hpos, hshape⟩, signature, hsig, _, hsigok, out, hloop, rfl⟩ := h
  refine ⟨voter, rev, cs, sig, key, signature, hj, hkey, rfl, hver, hpos, rfl, hsig, hsigok, ?_⟩
  simp only [checkContests, bind_ok, pure_ok] at hloop
  obtain ⟨_, _, out, hloop, rfl⟩ := hloop
  rw [← Array.forIn_toList] at hloop
  have hlen : cs.toList.length = e.widths.length := by simpa using hshape
  have := forIn_ok (f := _)
    (inv := fun (rest : List Json) (s : Array Cipher × List Nat × Std.Legacy.Range) =>
      s.2.1.length = rest.length ∧ s.2.2.stop - s.2.2.start = rest.length ∧ s.2.2.step = 1 ∧
      s.1.size + s.2.1.sum = e.widths.sum)
    (post := fun s => s.1.size = e.widths.sum) ?_ ?_ cs.toList _ out ?_ hloop
  · simpa using this
  · intro c rest s r hinv hr
    obtain ⟨votes, ws, rg⟩ := s
    obtain ⟨hws, hrg, hstep, hsum⟩ := hinv
    simp only [List.length_cons] at hws hrg hstep hsum hr
    cases ws with
    | nil => simp at hws
    | cons w ws =>
      have hnext : Std.Stream.next? rg = some (rg.start, { rg with start := rg.start + rg.step }) :=
        ite_eq_left (by omega)
      rw [hnext] at hr
      dsimp only at hr
      rw [show Std.Stream.next? (w :: ws) = some (w, ws) from rfl] at hr
      dsimp only at hr
      simp only [bind_ok, pure_ok] at hr
      obtain ⟨vs, hvs, rfl⟩ := hr
      have := checkContest_length hvs
      simp only [List.length_cons, List.sum_cons, Array.size_append, List.size_toArray] at *
      refine ⟨by omega, by omega, hstep, by omega⟩
  · intro s hinv
    obtain ⟨votes, ws, rg⟩ := s
    obtain ⟨hws, -, -, hsum⟩ := hinv
    cases ws with
    | nil => simpa using hsum
    | cons w ws => simp at hws
  · refine ⟨hlen.symm, ?_, rfl, ?_⟩
    · show cs.size - 0 = cs.toList.length
      simp
    · show (#[] : Array Cipher).size + e.widths.sum = e.widths.sum
      simp

/-- An accepted configuration hashes to the supplied pin, and that digest is the
    election's pin. It names four distinct witness keys, a nonempty roll size, a
    nonempty voting window and at least one contest. -/
theorem election_ok {expected : Bytes} {config : Json} {e : Election}
    (h : election expected config = .ok e) :
    digest "config" config = expected ∧ e.pin = expected ∧ e.witnesses.length = 4 ∧
      (e.intake :: e.witnesses).Nodup ∧ 0 < e.eligible ∧ e.eligible < 2^32 ∧
      e.start < e.stop ∧ e.stop < 2^32 ∧ e.roll.size = 32 ∧ e.widths ≠ [] := by
  revert h
  unfold election
  refine config_elim (α := Check Election) (P := fun res => res = .ok e → _) config _ _ ?_
    (fun h => absurd h throw_ne_ok)
  intro epoch title cs t0 t1 n roll gs key ws _ h
  rw [bind_ok] at h; obtain ⟨_, hpin, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, _, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, _, h⟩ := h
  rw [bind_ok] at h; obtain ⟨contests, _, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, hwidths, h⟩ := h
  rw [bind_ok] at h; obtain ⟨start, _, h⟩ := h
  rw [bind_ok] at h; obtain ⟨stop, hstop, h⟩ := h
  rw [bind_ok] at h; obtain ⟨eligible, heligible, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, hbounds, h⟩ := h
  rw [bind_ok] at h; obtain ⟨intake, _, h⟩ := h
  rw [bind_ok] at h; obtain ⟨witnesses, _, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, hkeys, h⟩ := h
  cases gs with
  | arr guardians =>
    rw [bind_ok] at h; obtain ⟨_, _, h⟩ := h
    rw [bind_ok] at h; obtain ⟨out, _, h⟩ := h
    rw [bind_ok] at h; obtain ⟨_, _, h⟩ := h
    rw [bind_ok] at h; obtain ⟨commitment, hroll, h⟩ := h
    rw [bind_ok] at h; obtain ⟨_, _, h⟩ := h
    rw [pure_ok] at h
    subst h
    simp only [require_ok, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq, Bool.not_eq_true',
      List.isEmpty_eq_false_iff] at hpin hwidths hbounds hkeys
    refine ⟨hpin, hpin, hkeys.1.1, hkeys.2, hbounds.2, uint_lt heligible, hbounds.1,
      uint_lt hstop, hex32_size hroll, ?_⟩
    simpa using hwidths.1.1
  | _ => exact absurd h throw_ne_ok

end SafeVote.Box
