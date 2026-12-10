import SafeVote.Format2.ContestRandomness
import SafeVote.Format2.PublicLimit

/-! # Draft integer-suite contest proofs (§§3.3, 6.3–6.6)

This module operates on one authenticated contest shape and one independently
derived ballot digest. Only the private preparer sees the seed or marks. It
is variable-time research code. No admission or credential decision lives here. -/

namespace SafeVote.Format2.ContestProof
open Cbor Profile
open ContestRandomness (Budget)

/-- No column index is present in the aggregate transcript. -/
inductive Purpose where
  | selection (column : UInt64)
  | limit

structure Scope where
  ballot : Digest
  contest : Token
  purpose : Purpose

def pair (a b : Bytes) : Value := .array [.bytes a, .bytes b]

def ciphertext (ct : Cipher) : Value := pair (point ct.a) (point ct.b)

def responses (rs : List Response) : Value :=
  .array (rs.map fun r => pair (scalar r.c) (scalar r.v))

/-- The suite supplies the concatenation of the two 512-byte points in
    each branch. The draft encodes them as distinct fields inside a pair. -/
def commitment (b : Bytes) : Value := pair (b.extract 0 512) (b.extract 512 b.size)

def Scope.fields (s : Scope) (ct : Cipher) (bound : UInt64) (commits : List Bytes) : Value :=
  let index : List Value := match s.purpose with
    | .selection j => [.uint j]
    | .limit => []
  .array ([.bytes s.ballot.val, .text s.contest.val] ++ index ++
    [.uint bound, ciphertext ct, .array (commits.map commitment)])

def Scope.prefix (s : Scope) : Bytes :=
  match s.purpose with
  | .selection _ => "sv2/selection".toUTF8.push 0
  | .limit => "sv2/limit".toUTF8.push 0

def Scope.input (s : Scope) (ct : Cipher) (bound : UInt64) (commits : List Bytes) : Bytes :=
  s.prefix ++ Cbor.encode (s.fields ct bound commits)

private theorem commitment_injective (a b : Bytes) (eq : commitment a = commitment b) : a = b := by
  simp only [commitment, pair, Value.array.injEq, List.cons.injEq, Value.bytes.injEq,
    and_true] at eq
  have rejoin (x : Bytes) : x.extract 0 512 ++ x.extract 512 x.size = x := by
    rw [ByteArray.extract_append_extract, Nat.zero_min, ByteArray.extract_zero_max_size]
  rw [← rejoin a, eq.1, eq.2, rejoin]

/-- The fifth byte distinguishes "selection" from "limit" before any CBOR
    enters the transcript. The remainder of each prefix is fixed. -/
private theorem Scope.prefix_eq {x y : Scope} {u v : Bytes}
    (same : x.prefix ++ u = y.prefix ++ v) : x.prefix = y.prefix := by
  have head := congrArg (fun b : Bytes => b.extract 0 5) same
  rw [ByteArray.extract_append, ByteArray.extract_append] at head
  have cut (s : Scope) : 5 - s.prefix.size = 0 := by
    cases s with | mk _ _ purpose => cases purpose <;> simp only [Scope.prefix] <;> decide
  simp only [Nat.zero_sub, cut, ByteArray.extract_same, ByteArray.append_empty] at head
  cases x with | mk _ _ px =>
    cases y with | mk _ _ py =>
      cases px <;> cases py <;> first | rfl | exact absurd head (by simp only [Scope.prefix]; decide)

/-- Before hashing, equal inputs fix the purpose and column (if any),
    the ballot and contest, both points, the bound and every commitment. -/
theorem Scope.input_fixes {x y : Scope} {a b : Cipher} {n m : UInt64} {r t : List Bytes}
    (ha : a.a < p ∧ a.b < p) (hb : b.a < p ∧ b.b < p)
    (size : (Cbor.encode (x.fields a n r)).size < 2^64)
    (same : x.input a n r = y.input b m t) :
    x = y ∧ a = b ∧ n = m ∧ r = t := by
  unfold input at same
  rw [← Scope.prefix_eq same] at same
  have eq := Cbor.encode_injective size ((ByteArray.append_right_inj _).mp same)
  have points (h : ciphertext a = ciphertext b) : a = b := by
    simp only [ciphertext, pair, Value.array.injEq, List.cons.injEq, Value.bytes.injEq, and_true] at h
    cases a
    cases b
    exact Cipher.mk.injEq .. |>.mpr ⟨point_injective ha.1 hb.1 h.1, point_injective ha.2 hb.2 h.2⟩
  cases x with | mk dx cx px =>
    cases y with | mk dy cy py =>
      cases px <;> cases py <;>
        simp only [fields, List.cons_append, List.nil_append,
          Value.array.injEq, List.cons.injEq, Value.bytes.injEq, Value.text.injEq, Value.uint.injEq,
          List.map_inj_right commitment_injective, and_true, reduceCtorEq, and_false] at eq
      · obtain ⟨hd, hc, hj, hn, hp, ht⟩ := eq
        cases Subtype.ext hd
        cases Subtype.ext hc
        cases hj
        exact ⟨rfl, points hp, hn, ht⟩
      · obtain ⟨hd, hc, hn, hp, ht⟩ := eq
        cases Subtype.ext hd
        cases Subtype.ext hc
        exact ⟨rfl, points hp, hn, ht⟩

/-- The key is already committed in H_B through H_K. Only the independently
    checked public shape supplies the bound, checked to fit before use. -/
def Scope.challenge (s : Scope) (_key : Nat) (ct : Cipher) (bound : Nat)
    (commits : List Bytes) : Nat :=
  num (sha (s.input ct bound.toUInt64 commits)) % q

theorem Scope.challenge_lt (s : Scope) (key : Nat) (ct : Cipher) (bound : Nat)
    (commits : List Bytes) : s.challenge key ct bound commits < q :=
  Nat.mod_lt _ q_pos

/-- For a fixed authenticated key, a passing proof of a false statement
    forces the draft hash to a value determined by the commitments and
    ciphertext. No random-oracle probability estimate is asserted here. -/
theorem Scope.forced {scope : Scope} {key : Nat} {ct : Cipher} {bound : Nat}
    {rs : List Response} (hk : member key = true) (hc : int4096.InGroup ct)
    (ok : int4096.limitOKWith scope.challenge key ct bound rs = true)
    (bad : ¬ int4096.EncryptsUpTo key ct bound) :
    let commits := int4096.branchCommits key ct.a ct.b rs
    scope.challenge key ct bound commits = int4096.forcedLimit key ct commits :=
  int4096_laws.answers_forced hk hc ok bad

def readColumn : Value → Check Cipher
  | .array [.bytes a, .bytes b] => do
    require (a.size == 512 && b.size == 512) "suite.element"
    let ct : Cipher := ⟨num a, num b⟩
    require (Box.PublicProof.publicMember ct.a && Box.PublicProof.publicMember ct.b) "suite.element"
    require (ct.a != 1) "ballot.shape"
    return ct
  | _ => .error "ballot.shape"

private def readBranch : Value → Check Response
  | .array [.bytes c, .bytes v] => do
    require (c.size == 32 && v.size == 32) "suite.element"
    let r : Response := ⟨num c, num v⟩
    require r.valid "suite.element"
    return r
  | _ => .error "ballot.shape"

def readProof : Value → Check (List Response)
  | .array xs => xs.mapM readBranch
  | _ => .error "ballot.shape"

/-- Reject impossible bounds before allocating branches or doing group work.
    Style and key authentication are caller obligations. -/
private def preflight (shape : ContestShape) (budget : Budget) (key : Nat) : Check Unit := do
  require (shape.textCiphertexts == 0) "class.unsupported"
  require (shape.columns > 0 && shape.bound > 0 && shape.votesAllowed > 0 &&
    (!shape.ranked || (shape.votesAllowed == 1 && shape.bound ≤ shape.columns))) "definition.invalid"
  require (shape.columns ≤ budget.maxColumns.toNat && shape.bound < 2^64 &&
    shape.votesAllowed < 2^64 && ContestRandomness.cost shape ≤ budget.maxDerivations.toNat &&
    ContestRandomness.payloadFloor .int4096 shape ≤ BallotPart.maxBytes) "limits.exceeded"
  require (key != 1 && Box.PublicProof.publicMember key) "suite.element"


private def checkValue (shape : ContestShape) (ballot : Digest) (key : Nat) :
    Value → Check Unit
  | .array [_, .array columns, .array proofs, .array limits, .array []] => do
    let cs ← columns.mapM readColumn
    let rs ← proofs.mapM readProof
    let sums ← limits.mapM readProof
    -- The structural check in bind fixes every list dimension before zipping.
    for ((ct, proof), j) in (cs.zip rs).zipIdx do
      let scope : Scope := ⟨ballot, shape.id, .selection j.toUInt64⟩
      require (PublicLimit.check scope.challenge key ct shape.bound proof) "proof.selection"
    for proof in sums do
      let scope : Scope := ⟨ballot, shape.id, .limit⟩
      require (PublicLimit.check scope.challenge key (int4096.product cs)
        shape.votesAllowed proof) "proof.limit"
  | _ => .error "ballot.shape"

/-- Check the exact signed part reference, then every column and the
    aggregate proof where required. The verifier has no private inputs. -/
def verify (shape : ContestShape) (budget : Budget) (ballot : Digest) (key : Nat)
    (expected : Digest) (raw : Bytes) : Check Unit := do
  preflight shape budget key
  let part ← BallotPart.bind shape expected raw
  checkValue shape ballot key part

/-- A passing proof check is about the exact bytes committed by the
    header, including the name, order and branch counts checked by bind. -/
theorem verify_bound {shape : ContestShape} {budget : Budget} {ballot : Digest}
    {key : Nat} {expected : Digest} {raw : Bytes}
    (ok : verify shape budget ballot key expected raw = .ok ()) :
    raw.size ≤ BallotPart.maxBytes ∧ sha raw = expected.val ∧
    ∃ part, raw = Cbor.encode part ∧ BallotPart.inspect shape part = .ok () ∧
      checkValue shape ballot key part = .ok () := by
  unfold verify at ok
  cases pre : preflight shape budget key with
  | error => simp [pre, Bind.bind, Except.bind] at ok
  | ok done =>
    cases done
    cases read : BallotPart.bind shape expected raw with
    | error => simp [pre, read, Bind.bind, Except.bind] at ok
    | ok part =>
      obtain ⟨sz, hash, bytes, inspected⟩ := BallotPart.bind_ok read
      exact ⟨sz, hash, part, bytes, inspected, by simpa [pre, read, Bind.bind, Except.bind] using ok⟩

def prove {bound : Nat} (scope : Scope) (key : Nat)
    (d : ContestRandomness.Draw .int4096 bound) : Check (List Response) :=
  int4096.limitProveWith scope.challenge key bound d.nonce.val d.mark d.witness.val d.sims

/-- Completeness for the actual draft challenge, including the aggregate
    when supplied with its summed nonce and mark. This is a statement about
    the lifted encryption, independent of the serialization round trip. -/
theorem prove_accepted {bound : Nat} {scope : Scope} {key : Nat}
    {d : ContestRandomness.Draw .int4096 bound} {rs : List Response}
    (hk : member key = true) (ok : prove scope key d = .ok rs) :
    int4096.limitOKWith scope.challenge key (int4096.lifted key d.nonce.val d.mark)
      bound rs = true :=
  int4096_laws.limitProveWith_accepted scope.challenge_lt hk ok

/-- An honest limit proof is accepted against the verifier's product of
    ciphertexts, with the original contest identifier and the ballot digest. -/
theorem limit_accepted {ctx : Nonce.Context} {shape : ContestShape} {budget : Budget}
    {marks : List Nat} {c : ContestRandomness.Contest .int4096 shape}
    {d : ContestRandomness.Draw .int4096 shape.votesAllowed} {key : Nat}
    (prepared : ContestRandomness.prepare .int4096 ctx shape budget marks = some c)
    (lim : c.limit = some d) (hk : member key = true) :
    let scope : Scope := ⟨ctx.ballot, shape.id, .limit⟩
    ∃ rs, prove scope key d = .ok rs ∧
      int4096.limitOKWith scope.challenge key
        (int4096.product (c.columns.map fun col => int4096.lifted key col.nonce.val col.mark))
        shape.votesAllowed rs = true := by
  let scope : Scope := ⟨ctx.ballot, shape.id, .limit⟩
  obtain ⟨rs, ok⟩ := d.prover_readyWith int4096 rfl scope.challenge key
  refine ⟨rs, ok, ?_⟩
  rw [ContestRandomness.prepare_product prepared lim int4096_laws rfl hk]
  exact prove_accepted hk ok

private def buildPart (shape : ContestShape) (ballot : Digest) (key : Nat)
    (draws : ContestRandomness.Contest .int4096 shape) : Check Value := do
  let columns := draws.columns.map fun d =>
    ciphertext (int4096.lifted key d.nonce.val d.mark)
  let proofs ← draws.columns.zipIdx.mapM fun (d, j) => do
    return responses (← prove ⟨ballot, shape.id, .selection j.toUInt64⟩ key d)
  let limits ← match draws.limit with
    | none => pure []
    | some d => do pure [responses (← prove ⟨ballot, shape.id, .limit⟩ key d)]
  return .array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]

def digest (raw : Bytes) : Digest := ⟨sha raw, Log.sha_size _⟩

/-- Private input enters only here. The caller must supply fresh randomness
    and a checked context. Never retry just a single position. -/
def sealPart (shape : ContestShape) (budget : Budget) (ballot : Digest) (key : Nat)
    (seed : Nonce.Seed) (marks : List Nat) : Check Bytes := do
  preflight shape budget key
  let some draws := ContestRandomness.prepare .int4096 ⟨seed, ballot, shape.id⟩ shape budget marks
    | throw "invalid-preparation"
  let raw := Cbor.encode (← buildPart shape ballot key draws)
  require (raw.size ≤ BallotPart.maxBytes) "row.oversize"
  return raw

end SafeVote.Format2.ContestProof
