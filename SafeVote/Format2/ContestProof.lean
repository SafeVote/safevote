import SafeVote.Profile.Checked
import SafeVote.Format2.ProofAssembly
import SafeVote.Cbor.SizeBounds
import SafeVote.Profile.FixedDecode
import SafeVote.Profile.ScalarPower
import SafeVote.Profile.ScalarMark
import SafeVote.Profile.ScalarSub
import SafeVote.Profile.ScalarMul
import SafeVote.Format2.ContestRandomness
import SafeVote.Format2.CombLimit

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

/-- The suite determines element widths and hashing. Both suites commit to
    exactly these fields, with the column present only for a selection. -/
def Scope.statement (s : Scope) (ct : Value) (bound : UInt64) (commits : List Value) : Value :=
  let index : List Value := match s.purpose with
    | .selection j => [.uint j]
    | .limit => []
  .array ([.bytes s.ballot.val, .text s.contest.val] ++ index ++
    [.uint bound, ct, .array commits])

def Scope.fields (s : Scope) (ct : Cipher) (bound : UInt64) (commits : List Bytes) : Value :=
  s.statement (ciphertext ct) bound (commits.map commitment)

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
        simp only [fields, statement, List.cons_append, List.nil_append,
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
    require (Profile.PublicProof.publicMember ct.a && Profile.PublicProof.publicMember ct.b) "suite.element"
    require (ct.a != 1) "ballot.shape"
    return ct
  | _ => .error "ballot.shape"

/-- The optional text field contains an ordered array of integer ciphertexts.
    Structural binding checks the declared count. Each chunk uses the same
    subgroup and nonidentity-pad checks as a mark, without a range proof. -/
def checkText : Value → Check Unit
  | .array [] => .ok ()
  | .array [.array chunks] => chunks.forM fun chunk => do
    let _ ← readColumn chunk
    pure ()
  | _ => .error "ballot.shape"

private def checkPartText : Value → Check Unit
  | .array [_, _, _, _, text] => checkText text
  | _ => .error "ballot.shape"

private def readBranch (width : Nat) (valid : Response → Bool) : Value → Check Response
  | .array [.bytes c, .bytes v] => do
    require (c.size == width && v.size == width) "suite.element"
    let r : Response := ⟨num c, num v⟩
    require (valid r) "suite.element"
    return r
  | _ => .error "ballot.shape"

def readProofWith (width : Nat) (valid : Response → Bool) : Value → Check (List Response)
  | .array xs => xs.mapM (readBranch width valid)
  | _ => .error "ballot.shape"

def readProof := readProofWith 32 Response.valid

/-- Reject impossible bounds before allocating branches or doing group work.
    Style and key authentication are caller obligations. -/
def checkDimensions (suite : Nonce.Suite) (shape : ContestShape) (budget : Budget) : Check Unit := do
  require (shape.textCiphertexts == 0) "class.unsupported"
  require (shape.columns > 0 && shape.bound > 0 && shape.votesAllowed > 0 &&
    (!shape.ranked || (shape.votesAllowed == 1 && shape.bound ≤ shape.columns))) "definition.invalid"
  require (shape.columns ≤ budget.maxColumns.toNat && shape.bound < 2^64 &&
    shape.votesAllowed < 2^64 && ContestRandomness.cost shape ≤ budget.maxDerivations.toNat &&
    ContestRandomness.payloadFloor suite shape ≤ BallotPart.maxBytes) "limits.exceeded"

private def preflight (shape : ContestShape) (budget : Budget) (key : Nat) : Check Unit := do
  checkDimensions .int4096 shape budget
  require (key != 1 && Profile.PublicProof.publicMember key) "suite.element"

/-- A text chunk adds one derived encryption nonce and two 512-byte elements.
    The sealer and the curve profile retain their own no-text check. -/
private def verifyPreflight (shape : ContestShape) (budget : Budget) (key : Nat) : Check Unit :=
  if shape.textCiphertexts = 0 then preflight shape budget key
  else do
    require (ContestRandomness.cost shape + shape.textCiphertexts ≤ budget.maxDerivations.toNat &&
      ContestRandomness.payloadFloor .int4096 shape + 1024 * shape.textCiphertexts ≤ BallotPart.maxBytes)
      "limits.exceeded"
    preflight {shape with textCiphertexts := 0} budget key

/-- Both public verifiers use the dimensions authenticated by BallotPart.bind.
    Only group operations, wire widths and the suite hash differ. -/
@[inline] def checkBoundPart {G : Type} (suite : Profile.Suite G)
    (column : Value → Check (Cipher G)) (proofsOf : Value → Check (List Response))
    (check : Scope → G → Cipher G → Nat → List Response → Bool)
    (shape : ContestShape) (ballot : Digest) (key : G) :
    Value → Check Unit
  | .array [_, .array columns, .array proofs, .array limits, _] => do
    let cs ← columns.mapM column
    let rs ← proofs.mapM proofsOf
    let sums ← limits.mapM proofsOf
    -- The structural check in bind fixes every list dimension before zipping.
    for ((ct, proof), j) in (cs.zip rs).zipIdx do
      let scope : Scope := ⟨ballot, shape.id, .selection j.toUInt64⟩
      require (check scope key ct shape.bound proof) "proof.selection"
    for proof in sums do
      let scope : Scope := ⟨ballot, shape.id, .limit⟩
      require (check scope key (suite.product cs)
        shape.votesAllowed proof) "proof.limit"
  | _ => .error "ballot.shape"

private def checkValue := checkBoundPart int4096 readColumn readProof
  (fun scope => PublicLimit.check scope.challenge)

/-- Check the exact signed part reference, then every column and the
    aggregate proof where required. The verifier has no private inputs. -/
def verify (shape : ContestShape) (budget : Budget) (ballot : Digest) (key : Nat)
    (expected : Digest) (raw : Bytes) : Check Unit := do
  verifyPreflight shape budget key
  let part ← BallotPart.bind shape expected raw
  checkPartText part
  checkValue shape ballot key part

open Profile.PublicProof

/-- Keep just the four bases per coordinate while decoding. Expand a
    coordinate's table only when the corresponding proof is reached. -/
private structure Cached where
  ct : Cipher
  left : Quarters
  right : Quarters
  hl : left = quarters ct.a
  hr : right = quarters ct.b

private def readPoint (n : Nat) : Check {qs // qs = quarters n} := do
  require (0 < n && n < p) "suite.element"
  let x := splitPower n
  require (x.1 == 1) "suite.element"
  return ⟨x.2, congrArg Prod.snd (splitPower_eq n)⟩

private theorem readPoint_eq (n : Nat) :
    readPoint n = (do
      require (publicMember n) "suite.element"
      return ⟨quarters n, rfl⟩) := by
  unfold readPoint publicMember member
  simp only [require, splitPower_eq]
  cases (decide (0 < n) && decide (n < p)) <;> cases (power n q == 1) <;> rfl

private def readCached : Value → Check Cached
  | .array [.bytes a, .bytes b] => do
    require (a.size == 512 && b.size == 512) "suite.element"
    let ct : Cipher := ⟨num a, num b⟩
    let left ← readPoint ct.a
    let right ← readPoint ct.b
    require (ct.a != 1) "ballot.shape"
    return ⟨ct, left.val, right.val, left.property, right.property⟩
  | _ => .error "ballot.shape"

private theorem readColumn_eq (v : Value) :
    readColumn v = Cached.ct <$> readCached v := by
  unfold readColumn readCached
  split
  · rename_i a b
    simp only [readPoint_eq, map_bind, map_pure, bind_assoc, pure_bind]
    cases publicMember (num a) <;> cases publicMember (num b) <;> rfl
  · rfl

private theorem readColumns_eq (xs : List Value) :
    xs.mapM readColumn = List.map Cached.ct <$> xs.mapM readCached := by
  induction xs with
  | nil => rfl
  | cons v vs ih =>
    simp only [List.mapM_cons, readColumn_eq, ih, bind_map_left, map_bind, map_pure,
      List.map_cons]

/-- The first quarter is the reduced base. Reuse it for the ciphertext
    itself, so the aggregate needs no new powers or duplicate products. -/
private theorem shifted_first (a b : Nat) :
    (Comb.shifted (quarters a) (quarters b)).a = mul a b := by
  rw [Comb.shifted_eq]
  exact Nat.mod_eq_of_lt (mul_lt a b)

private def Cached.times (x y : Cached) : Cached :=
  let l := Comb.shifted x.left y.left
  let r := Comb.shifted x.right y.right
  ⟨⟨l.a, r.a⟩, l, r,
    by dsimp only [l]; rw [x.hl, y.hl, shifted_first, Comb.shifted_eq],
    by dsimp only [r]; rw [x.hr, y.hr, shifted_first, Comb.shifted_eq]⟩

private theorem Cached.times_eq (x y : Cached) :
    (x.times y).ct = int4096.times x.ct y.ct := by
  simp only [times, x.hl, y.hl, x.hr, y.hr, shifted_first]
  rfl

private def aggregate (xs : List Cached) : Cached :=
  let one : Quarters := ⟨1,1,1,1⟩
  have h : one = quarters 1 := by simp [one, quarters, one_power, Nat.mod_eq_of_lt one_lt_p]
  xs.foldl Cached.times ⟨⟨1, 1⟩, one, one, h, h⟩

private theorem aggregate_eq (xs : List Cached) :
    (aggregate xs).ct = int4096.product (xs.map Cached.ct) := by
  have step (ys : List Cached) (init : Cached) :
      (ys.foldl Cached.times init).ct = (ys.map Cached.ct).foldl int4096.times init.ct := by
    induction ys generalizing init with
    | nil => rfl
    | cons y ys ih => rw [List.foldl_cons, ih, Cached.times_eq, List.map_cons, List.foldl_cons]
  exact step xs _

private def Cached.check (c : Cached) (scope : Scope) (key : Nat) (k : Comb.Prepared key)
    (bound : Nat) (rs : List Response) :=
  CombLimit.check scope.challenge key k c.ct (Comb.prepare _ c.left c.hl)
    (Comb.prepare _ c.right c.hr) bound rs

private def checkPrepared (shape : ContestShape) (ballot : Digest) (key : Nat) :
    Value → Check Unit
  | .array [_, .array columns, .array proofs, .array limits, _] => do
    let cs ← columns.mapM readCached
    let rs ← proofs.mapM readProof
    let sums ← limits.mapM readProof
    let k := Comb.keyTable key
    for ((ct, proof), j) in (cs.zip rs).zipIdx do
      let scope : Scope := ⟨ballot, shape.id, .selection j.toUInt64⟩
      require (ct.check scope key k shape.bound proof) "proof.selection"
    for proof in sums do
      let scope : Scope := ⟨ballot, shape.id, .limit⟩
      require ((aggregate cs).check scope key k shape.votesAllowed proof) "proof.limit"
  | _ => .error "ballot.shape"

private theorem checkPrepared_eq : checkPrepared = checkValue := by
  funext shape ballot key v
  unfold checkPrepared checkValue checkBoundPart
  split
  · simp only [readColumns_eq, bind_map_left, List.zip_map_left, List.zipIdx_map,
      List.forIn_map, Cached.check, CombLimit.check_eq, aggregate_eq, Prod.map, id_eq]
  · rfl

/-- Exercise the portable public verifier in native tests. Both paths check
    the same pinned bytes and preserve every rejection, including its order. -/
def verifyPortable (shape : ContestShape) (budget : Budget) (ballot : Digest) (key : Nat)
    (expected : Digest) (raw : Bytes) : Check Unit := do
  verifyPreflight shape budget key
  let part ← BallotPart.bind shape expected raw
  checkPartText part
  checkPrepared shape ballot key part

theorem verifyPortable_eq : verifyPortable = verify := by
  unfold verifyPortable verify
  rw [checkPrepared_eq]

private def selectedVerify :=
  if System.Platform.target == "wasm32-wasip1" then verifyPortable else verify

@[csimp] private theorem verify_eq_selected : verify = selectedVerify := by
  unfold selectedVerify
  split
  · exact verifyPortable_eq.symm
  · rfl

/-- A passing proof check is about the exact bytes committed by the
    header, including the name, order and branch counts checked by bind. -/
theorem verify_bound {shape : ContestShape} {budget : Budget} {ballot : Digest}
    {key : Nat} {expected : Digest} {raw : Bytes}
    (ok : verify shape budget ballot key expected raw = .ok ()) :
    raw.size ≤ BallotPart.maxBytes ∧ sha raw = expected.val ∧
    ∃ part, raw = Cbor.encode part ∧ BallotPart.inspect shape part = .ok () ∧
      checkValue shape ballot key part = .ok () := by
  unfold verify at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨part, bound, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, _, marks⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨sz, hash, bytes, inspected⟩ := BallotPart.bind_ok bound
  exact ⟨sz, hash, part, bytes, inspected, marks⟩

theorem verify_text {shape budget ballot key expected raw name columns proofs limit text}
    (ok : verify shape budget ballot key expected raw = .ok ())
    (bound : BallotPart.bind shape expected raw = .ok
      (.array [name, .array columns, .array proofs, limit, text])) :
    checkText text = .ok () := by
  unfold verify at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, read, ok⟩ := Profile.Checked.bind_ok.mp ok
  cases Except.ok.inj (read.symm.trans bound)
  obtain ⟨u, checked, _⟩ := Profile.Checked.bind_ok.mp ok
  cases u
  exact checked

/-- Each prepared draw carries the bound needed for a fixed-width encoding. -/
private def markScalar {bound : Nat} (d : ContestRandomness.Draw .int4096 bound) : Scalar256 :=
  Scalar256.ofMark d.mark (Nat.lt_of_le_of_lt d.mark_le d.fits)

private theorem markScalar_val {bound : Nat} (d : ContestRandomness.Draw .int4096 bound) :
    (markScalar d).val = d.mark :=
  Scalar256.ofMark_val _ _

private def liftedDraw {bound : Nat} (key : Nat)
    (d : ContestRandomness.Draw .int4096 bound) : Cipher :=
  ⟨Scalar256.power g d.nonce, Scalar256.powerProduct key d.nonce g (markScalar d)⟩

theorem liftedDraw_eq {bound : Nat} (key : Nat) (d : ContestRandomness.Draw .int4096 bound) :
    liftedDraw key d = int4096.lifted key d.nonce.val d.mark := by
  rw [liftedDraw, Scalar256.powerProduct_eq key d.nonce g (markScalar d), markScalar_val]
  rfl

/-- The exact existing CBOR transcript, reduced directly into a scalar. -/
def Scope.fixedChallenge (scope : Scope) (ct : Cipher) (bound : Nat)
    (commits : List Bytes) : Scalar256 :=
  let msg := scope.input ct bound.toUInt64 commits
  Scalar256.fromDigest (sha msg) (Hash.Sha256.sha256 msg).size_eq

theorem Scope.fixedChallenge_val (scope : Scope) (key : Nat) (ct : Cipher)
    (bound : Nat) (commits : List Bytes) :
    (scope.fixedChallenge ct bound commits).val = scope.challenge key ct bound commits :=
  Scalar256.fromDigest_val _ (Hash.Sha256.sha256 (scope.input ct bound.toUInt64 commits)).size_eq

private def proveLifted {bound : Nat} (scope : Scope) (key : Nat)
    (d : ContestRandomness.Draw .int4096 bound) (ct : Cipher) : Check (List Response) :=
  proveFixed scope.fixedChallenge key ct bound d.mark d.nonce d.witness d.raw

/-- Scan every public branch twice. The first scan constructs the
    commitments and the second substitutes the completed response. -/
def prove {bound : Nat} (scope : Scope) (key : Nat)
    (d : ContestRandomness.Draw .int4096 bound) : Check (List Response) :=
  proveLifted scope key d (liftedDraw key d)

/-- Every prepared draw gives the exact response list of the generic prover. -/
theorem prove_eq_reference {bound : Nat} (scope : Scope) (key : Nat)
    (d : ContestRandomness.Draw .int4096 bound) :
    prove scope key d =
      int4096.limitProveWith scope.challenge key bound d.nonce.val d.mark d.witness.val d.sims :=
  proveFixed_eq_reference scope.fixedChallenge scope.challenge key (liftedDraw key d) bound
    d.mark d.nonce d.witness d.raw (liftedDraw_eq key d)
    (scope.fixedChallenge_val key _ bound) d.fits d.mark_le d.positive d.rawCount

/-- Completeness for the actual draft challenge, including the aggregate
    when supplied with its summed nonce and mark. This is a statement about
    the lifted encryption, independent of the serialization round trip. -/
theorem prove_accepted {bound : Nat} {scope : Scope} {key : Nat}
    {d : ContestRandomness.Draw .int4096 bound} {rs : List Response}
    (hk : member key = true) (ok : prove scope key d = .ok rs) :
    int4096.limitOKWith scope.challenge key (int4096.lifted key d.nonce.val d.mark)
      bound rs = true :=
  int4096_laws.limitProveWith_accepted scope.challenge_lt hk ((prove_eq_reference scope key d).symm.trans ok)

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
  rw [← prove_eq_reference] at ok
  refine ⟨rs, ok, ?_⟩
  rw [ContestRandomness.prepare_product prepared lim int4096_laws rfl hk]
  exact prove_accepted hk ok

private def buildPart (shape : ContestShape) (ballot : Digest) (key : Nat)
    (draws : ContestRandomness.Contest .int4096 shape) : Check Value := do
  -- Use each lifted ciphertext for both the transcript and the encoded column.
  let lifted := draws.columns.map fun d => (d, liftedDraw key d)
  let columns := lifted.map fun (_, ct) => ciphertext ct
  let proofs ← lifted.zipIdx.mapM fun ((d, ct), j) => do
    return responses (← proveLifted ⟨ballot, shape.id, .selection j.toUInt64⟩ key d ct)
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

private theorem step_ok {α β : Type} {x : Check α} {f : α → Check β} {b : β}
    (ok : (x >>= f) = .ok b) : ∃ a, x = .ok a ∧ f a = .ok b := by
  cases x with
  | error => cases ok
  | ok a => exact ⟨a, rfl, ok⟩

private theorem preflight_member {shape : ContestShape} {budget : Budget} {key : Nat}
    (ok : preflight shape budget key = .ok ()) : member key = true := by
  unfold preflight at ok
  obtain ⟨_, _, ok⟩ := step_ok ok
  simp [require, Profile.PublicProof.publicMember] at ok
  exact ok.2

/-- Each entry of a successful checked traversal has a corresponding
    result at the same index, and no extra results were appended. -/
theorem traversal {α β : Type} {f : α → Check β} {xs : List α} {ys : List β}
    (ok : xs.mapM f = .ok ys) :
    ys.length = xs.length ∧ ∀ {i : Nat} {x : α}, xs[i]? = some x →
      ∃ y, ys[i]? = some y ∧ f x = .ok y := by
  induction xs generalizing ys with
  | nil =>
    cases ok
    exact ⟨rfl, by simp⟩
  | cons a rest ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨b, first, more⟩ := step_ok ok
    obtain ⟨tail, next, final⟩ := step_ok more
    cases final
    obtain ⟨len, atRest⟩ := ih next
    refine ⟨by simp [len], ?_⟩
    intro i x atIndex
    cases i with
    | zero =>
      simp at atIndex
      subst a
      exact ⟨b, rfl, first⟩
    | succ j => exact atRest (i := j) atIndex

/-- The very responses emitted by the sealer satisfy the public equations.
    This statement is about values before decoding the resulting bytes. -/
structure Accepted (shape : ContestShape) (ballot : Digest) (key : Nat)
    (draws : ContestRandomness.Contest .int4096 shape) (proofs limits : List Value) : Prop where
  length : proofs.length = shape.columns
  selection : ∀ {i : Nat} {d}, draws.columns[i]? = some d →
    ∃ rs, proofs[i]? = some (responses rs) ∧
      PublicLimit.check (Scope.challenge ⟨ballot, shape.id, .selection i.toUInt64⟩)
        key (int4096.lifted key d.nonce.val d.mark) shape.bound rs = true
  aggregate : match draws.limit with
    | none => limits = []
    | some _ => ∃ rs, limits = [responses rs] ∧
        PublicLimit.check (Scope.challenge ⟨ballot, shape.id, .limit⟩) key
          (int4096.product (draws.columns.map fun d => int4096.lifted key d.nonce.val d.mark))
          shape.votesAllowed rs = true

/-- Keep the exact prover outputs that the sealer put in the two proof
    arrays. Public acceptance alone would not identify those responses. -/
structure Emitted (shape : ContestShape) (ballot : Digest) (key : Nat)
    (draws : ContestRandomness.Contest .int4096 shape) (proofs limits : List Value) : Prop where
  keyMember : member key = true
  length : proofs.length = shape.columns
  selection : ∀ {i : Nat} {d}, draws.columns[i]? = some d →
    ∃ rs, proofs[i]? = some (responses rs) ∧
      prove ⟨ballot, shape.id, .selection i.toUInt64⟩ key d = .ok rs
  aggregate : match draws.limit with
    | none => limits = []
    | some d => ∃ rs, limits = [responses rs] ∧ prove ⟨ballot, shape.id, .limit⟩ key d = .ok rs

theorem Emitted.accepted {shape : ContestShape} {budget : Budget} {ballot : Digest}
    {key : Nat} {seed : Nonce.Seed} {marks : List Nat}
    {draws : ContestRandomness.Contest .int4096 shape} {proofs limits : List Value}
    (sent : Emitted shape ballot key draws proofs limits)
    (prepared : ContestRandomness.prepare .int4096 ⟨seed, ballot, shape.id⟩ shape budget marks =
      some draws) : Accepted shape ballot key draws proofs limits := by
  refine ⟨sent.length, ?_, ?_⟩
  · intro i d found
    obtain ⟨rs, here, made⟩ := sent.selection found
    exact ⟨rs, here, prove_accepted sent.keyMember made⟩
  · have h := sent.aggregate
    cases present : draws.limit with
    | none => rw [present] at h; exact h
    | some d =>
      rw [present] at h
      obtain ⟨rs, here, made⟩ := h
      refine ⟨rs, here, ?_⟩
      rw [ContestRandomness.prepare_product prepared present int4096_laws rfl sent.keyMember]
      exact prove_accepted sent.keyMember made

theorem sealPart_emitted {shape : ContestShape} {budget : Budget} {ballot : Digest}
    {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (ok : sealPart shape budget ballot key seed marks = .ok raw) :
    ∃ draws proofs limits,
      ContestRandomness.prepare .int4096 ⟨seed, ballot, shape.id⟩ shape budget marks = some draws ∧
      raw = Cbor.encode (.array [.text shape.id.val,
        .array (draws.columns.map fun d => ciphertext (int4096.lifted key d.nonce.val d.mark)),
        .array proofs, .array limits, .array []]) ∧
      Emitted shape ballot key draws proofs limits := by
  unfold sealPart at ok
  obtain ⟨u, pre, ok⟩ := step_ok ok
  cases u
  have hk := preflight_member pre
  split at ok
  · rename_i draws prepared
    obtain ⟨part, built, ok⟩ := step_ok ok
    obtain ⟨_, _, ok⟩ := step_ok ok
    cases ok
    simp only [buildPart, List.zipIdx_map, List.mapM_map, List.map_map, Function.comp_def,
      Prod.map, id_eq, ← prove.eq_1] at built
    simp only [liftedDraw_eq] at built
    obtain ⟨proofs, emitted, built⟩ := step_ok built
    obtain ⟨len, atProof⟩ := traversal emitted
    rw [List.length_zipIdx, draws.count] at len
    have selections : ∀ {i : Nat} {d}, draws.columns[i]? = some d →
        ∃ rs, proofs[i]? = some (responses rs) ∧
          prove ⟨ballot, shape.id, .selection i.toUInt64⟩ key d = .ok rs := by
      intro i d col
      have indexed : draws.columns.zipIdx[i]? = some (d, i) := by
        simp [List.getElem?_zipIdx, col]
      obtain ⟨v, here, produced⟩ := atProof indexed
      obtain ⟨rs, made, done⟩ := step_ok produced
      cases done
      exact ⟨rs, here, made⟩
    split at built
    · rename_i absent
      cases built
      exact ⟨draws, proofs, [], prepared, rfl, hk, len, selections, by simp [absent]⟩
    · rename_i d present
      obtain ⟨rs, made, built⟩ := step_ok built
      cases built
      refine ⟨draws, proofs, [responses rs], prepared, rfl, hk, len, selections, ?_⟩
      rw [present]
      exact ⟨rs, rfl, made⟩
  · cases ok

theorem sealPart_proofs {shape : ContestShape} {budget : Budget} {ballot : Digest}
    {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (ok : sealPart shape budget ballot key seed marks = .ok raw) :
    ∃ draws proofs limits,
      ContestRandomness.prepare .int4096 ⟨seed, ballot, shape.id⟩ shape budget marks = some draws ∧
      raw = Cbor.encode (.array [.text shape.id.val,
        .array (draws.columns.map fun d => ciphertext (int4096.lifted key d.nonce.val d.mark)),
        .array proofs, .array limits, .array []]) ∧
      Accepted shape ballot key draws proofs limits := by
  obtain ⟨draws, proofs, limits, prepared, bytes, sent⟩ := sealPart_emitted ok
  exact ⟨draws, proofs, limits, prepared, bytes, sent.accepted prepared⟩

/-- Successful sealing returns the canonical contest bytes with precisely
    the lifted ciphertexts of the prepared draws, in their original order. -/
theorem sealPart_fields {shape : ContestShape} {budget : Budget} {ballot : Digest}
    {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (ok : sealPart shape budget ballot key seed marks = .ok raw) :
    ∃ draws proofs limits,
      ContestRandomness.prepare .int4096 ⟨seed, ballot, shape.id⟩ shape budget marks = some draws ∧
      raw = Cbor.encode (.array [.text shape.id.val,
        .array (draws.columns.map fun d => ciphertext (int4096.lifted key d.nonce.val d.mark)),
        .array proofs, .array limits, .array []]) := by
  obtain ⟨draws, proofs, limits, prepared, raw, _⟩ := sealPart_proofs ok
  exact ⟨draws, proofs, limits, prepared, raw⟩

/-! ## Reading the sealed values back through the public verifier -/

private theorem read_responses
    {rs : List Response} (valid : ∀ r ∈ rs, int4096.validResponse r = true) :
    readProof (responses rs) = .ok rs := by
  simp only [responses, readProof, readProofWith]
  induction rs with
  | nil => rfl
  | cons r rs ih =>
    have vr := valid r (List.mem_cons_self ..)
    have ok : r.valid = true := vr
    obtain ⟨hc, hv⟩ := Suite.validResponse_iff.mp vr
    have rc : num (scalar r.c) = r.c := num_fixed (Nat.lt_of_lt_of_le hc q_le_scalar)
    have rv : num (scalar r.v) = r.v := num_fixed (Nat.lt_of_lt_of_le hv q_le_scalar)
    have branch : readBranch 32 Response.valid (pair (scalar r.c) (scalar r.v)) = .ok r := by
      simp [readBranch, pair, rc, rv, show ∀ n, (scalar n).size = 32 from fixed_size 32,
        require, ok, Bind.bind, Except.bind]
      rfl
    rw [List.map_cons, List.mapM_cons, branch, ih (fun s h => valid s (List.mem_cons_of_mem _ h))]
    rfl

theorem read_checked
    {rs : List Response} {key bound : Nat} {ct : Cipher} {scope : Scope}
    (ok : PublicLimit.check scope.challenge key ct bound rs = true) :
    readProof (responses rs) = .ok rs :=
  read_responses (Suite.limitOKWith_iff.mp ok).2.2.1

theorem read_lifted
    {key : Nat} (hk : member key = true) {bound : Nat}
    (d : ContestRandomness.Draw .int4096 bound) :
    readColumn (ciphertext (int4096.lifted key d.nonce.val d.mark)) =
      .ok (int4096.lifted key d.nonce.val d.mark) := by
  let ct := int4096.lifted key d.nonce.val d.mark
  have group : member ct.a = true ∧ member ct.b = true :=
    int4096_laws.lifted_inGroup hk d.nonce.val d.mark
  have point_ok {x : Nat} (h : member x = true) : num (fixed 512 x) = x :=
    num_fixed (Nat.lt_trans (member_iff.mp h).2.1 p_fits)
  have first : (ct.a != 1) = true := by
    apply bne_iff_ne.mpr
    intro eq
    exact (Nat.ne_of_gt d.nonce_pos) (g_log _ 0 d.nonce.property
      (Nat.lt_trans d.nonce_pos d.nonce.property) (eq.trans (power_zero g).symm))
  change readColumn (ciphertext ct) = .ok ct
  simp only [ciphertext, pair, readColumn, point, fixed_size, point_ok group.1,
    point_ok group.2, Profile.PublicProof.publicMember, group.1, group.2, first]
  rfl

private theorem allM {α β : Type} {f : α → Check β} {xs : List α}
    (each : ∀ x ∈ xs, ∃ y, f x = .ok y) : ∃ ys, xs.mapM f = .ok ys := by
  induction xs with
  | nil => exact ⟨[], rfl⟩
  | cons a as ih =>
    obtain ⟨b, hb⟩ := each a (List.mem_cons_self ..)
    obtain ⟨bs, hbs⟩ := ih (fun x hx => each x (List.mem_cons_of_mem _ hx))
    exact ⟨b :: bs, by rw [List.mapM_cons, hb, hbs]; rfl⟩

private theorem loop_ok {α : Type} {xs : List α} {f : α → PUnit → Check (ForInStep PUnit)}
    (each : ∀ a ∈ xs, f a .unit = .ok (.yield .unit)) :
    forIn xs .unit f = .ok .unit := by
  induction xs with
  | nil => rfl
  | cons a as ih =>
    rw [List.forIn_cons, each a (List.mem_cons_self ..)]
    exact ih (fun x hx => each x (List.mem_cons_of_mem _ hx))

private theorem read_columns {key bound : Nat} (hk : member key = true)
    (ds : List (ContestRandomness.Draw .int4096 bound)) :
    (ds.map fun d => ciphertext (int4096.lifted key d.nonce.val d.mark)).mapM readColumn =
      .ok (ds.map fun d => int4096.lifted key d.nonce.val d.mark) := by
  induction ds with
  | nil => rfl
  | cons d ds ih =>
    rw [List.map_cons, List.mapM_cons, read_lifted hk, ih]
    rfl

theorem Accepted.readSelections {shape : ContestShape} {ballot : Digest} {key : Nat}
    {draws : ContestRandomness.Contest .int4096 shape} {proofs limits : List Value}
    (h : Accepted shape ballot key draws proofs limits) :
    ∃ rows, proofs.mapM readProof = .ok rows := by
  have aligned (i : Nat) (hi : i < proofs.length) : i < draws.columns.length := by
    rwa [draws.count, ← h.length]
  have readable : ∀ x ∈ proofs, ∃ rs, readProof x = .ok rs := by
    intro x hx
    obtain ⟨i, hi, rfl⟩ := List.getElem_of_mem hx
    obtain ⟨rs, atRow, verified⟩ := h.selection (List.getElem?_eq_getElem (aligned i hi))
    rw [List.getElem?_eq_getElem hi] at atRow
    rw [Option.some.inj atRow]
    exact ⟨rs, read_checked verified⟩
  exact allM readable

private theorem Accepted.check {shape : ContestShape} {ballot : Digest} {key : Nat}
    {draws : ContestRandomness.Contest .int4096 shape} {proofs limits : List Value}
    (h : Accepted shape ballot key draws proofs limits) (hk : member key = true) :
    checkValue shape ballot key (.array [.text shape.id.val,
      .array (draws.columns.map fun d => ciphertext (int4096.lifted key d.nonce.val d.mark)),
      .array proofs, .array limits, .array []]) = .ok () := by
  obtain ⟨rs, parsed⟩ := h.readSelections
  have sum : ∃ sums, limits.mapM readProof = .ok sums ∧ ∀ r ∈ sums,
      PublicLimit.check (Scope.challenge ⟨ballot, shape.id, .limit⟩) key
        (int4096.product (draws.columns.map fun d => int4096.lifted key d.nonce.val d.mark))
        shape.votesAllowed r = true := by
    have present := h.aggregate
    split at present
    · subst limits
      exact ⟨[], rfl, by simp⟩
    · obtain ⟨r, rfl, valid⟩ := present
      exact ⟨[r], by rw [List.mapM_cons, read_checked valid]; rfl, by simpa using valid⟩
  obtain ⟨sums, sumsRead, sumsOK⟩ := sum
  simp only [checkValue, checkBoundPart, read_columns hk, parsed, sumsRead, Bind.bind, Except.bind]
  rw [loop_ok]
  · simp only
    rw [loop_ok]
    · rfl
    · intro r hr
      rw [sumsOK r hr]
      rfl
  · rintro ⟨⟨ct, r⟩, j⟩ hj
    obtain ⟨i, atIndex⟩ := List.mem_iff_getElem?.mp hj
    rw [List.getElem?_zipIdx, Nat.zero_add, Option.map_eq_some_iff] at atIndex
    obtain ⟨⟨_,_⟩, atPair, eq⟩ := atIndex
    cases eq
    obtain ⟨atCt, atRs⟩ := List.getElem?_zip_eq_some.mp atPair
    rw [List.getElem?_map, Option.map_eq_some_iff] at atCt
    obtain ⟨d, atD, eq⟩ := atCt
    obtain ⟨values, atValue, valid⟩ := h.selection atD
    obtain ⟨actual, atActual, read⟩ := (traversal parsed).2 atValue
    rw [read_checked valid] at read
    cases read
    rw [atActual] at atRs
    cases atRs
    cases eq
    erw [valid]
    rfl

/-- Once the sealer succeeds, verification of its exact bytes can only
    fail at structural binding. This includes refusals for a wrong digest.
    The equation does not assume that a hash is injective. -/
theorem verify_sealed {shape : ContestShape} {budget : Budget} {ballot : Digest}
    {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (sealed : sealPart shape budget ballot key seed marks = .ok raw) (expected : Digest) :
    verify shape budget ballot key expected raw =
      (do let _ ← BallotPart.bind shape expected raw; pure ()) := by
  obtain ⟨draws, proofs, limits, _, bytes, accepted⟩ := sealPart_proofs sealed
  unfold sealPart at sealed
  obtain ⟨u, pre, _⟩ := step_ok sealed
  cases u
  have noText : shape.textCiphertexts = 0 := by
    obtain ⟨_, dimensions, _⟩ := step_ok pre
    obtain ⟨_, none, _⟩ := step_ok dimensions
    exact beq_iff_eq.mp (Profile.Checked.require_ok.mp none)
  unfold verify
  simp only [verifyPreflight, noText, ite_true]
  cases bound : BallotPart.bind shape expected raw with
  | error => simp [pre, Bind.bind, Except.bind]
  | ok part =>
    obtain ⟨size, _, encoded, _⟩ := BallotPart.bind_ok bound
    have small : (encode part).size < 2 ^ 64 := by
      rw [← encoded]
      exact Nat.lt_of_le_of_lt size (by decide)
    have same := Cbor.encode_injective small (encoded.symm.trans bytes)
    subst part
    rw [pre]
    exact accepted.check (preflight_member pre)


/-- The constructor itself enforces the physical part limit and the
    dimensions needed by the structural reader. No prior validation of
    the supplied shape is assumed. -/
theorem sealPart_bounds {shape : ContestShape} {budget : Budget} {ballot : Digest}
    {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (ok : sealPart shape budget ballot key seed marks = .ok raw) :
    raw.size ≤ BallotPart.maxBytes ∧ 0 < shape.columns ∧ 0 < shape.bound ∧
    0 < shape.votesAllowed ∧ shape.textCiphertexts = 0 := by
  unfold sealPart at ok
  obtain ⟨u, pre, ok⟩ := step_ok ok
  unfold preflight at pre
  obtain ⟨_, pre, _⟩ := step_ok pre
  unfold checkDimensions at pre
  obtain ⟨_, text, pre⟩ := step_ok pre
  obtain ⟨_, dims, _⟩ := step_ok pre
  simp [require] at text dims
  split at ok
  · obtain ⟨part, _, ok⟩ := step_ok ok
    obtain ⟨_, size, ok⟩ := step_ok ok
    cases ok
    simp [require] at size
    exact ⟨size, dims.1, dims.2.1, dims.2.2.1, text⟩
  · cases ok

/-! ## Construction within the encoded size limit -/
open ContestRandomness (Fits SafeDraws)

private theorem pair_size (x y : Bytes) :
    (encode (pair x y)).size ≤ 27 + x.size + y.size := by
  simp only [pair, encode_array, List.length_cons, List.length_nil, Nat.reduceAdd,
    encodeAll_cons, encodeAll_nil, encode_bytes, ByteArray.size_append, ByteArray.size_empty]
  have := head_bound 4 2
  have := head_bound 2 x.size
  have := head_bound 2 y.size
  omega

private theorem list_bytes {α : Type} (xs : List α) (f : α → Value) (n : Nat)
    (one : ∀ x, (encode (f x)).size ≤ n) :
    (encodeAll (xs.map f)).size ≤ n * xs.length := by
  induction xs with
  | nil => simp [encodeAll_nil]
  | cons x xs ih =>
    rw [List.map_cons, encodeAll_cons, ByteArray.size_append, List.length_cons, Nat.mul_succ]
    have := one x
    omega

private theorem response_bytes (rs : List Response) :
    (encode (responses rs)).size ≤ 9 + 91 * rs.length := by
  rw [responses, encode_array, ByteArray.size_append]
  apply Nat.add_le_add (head_bound _ _)
  apply list_bytes
  intro x
  simpa only [scalar, fixed_size] using pair_size (scalar x.c) (scalar x.v)

private theorem emit_one {bound : Nat} (d : ContestRandomness.Draw .int4096 bound)
    (scope : Scope) {key : Nat} (hk : member key = true) :
    ∃ rs, prove scope key d = .ok rs ∧
      (encode (responses rs)).size ≤ 9 + 91 * (bound + 1) := by
  obtain ⟨rs, ok⟩ := d.prover_readyWith int4096 rfl scope.challenge key
  have made : prove scope key d = .ok rs := (prove_eq_reference scope key d).trans ok
  have size := (Suite.limitOKWith_iff.mp (prove_accepted hk made)).2.1
  exact ⟨rs, made, size ▸ response_bytes rs⟩

private theorem selection_bytes {bound : Nat} (xs : List (ContestRandomness.Draw .int4096 bound × Nat))
    (ballot : Digest) (id : Token) {key : Nat} (hk : member key = true) :
    ∃ ps, (xs.mapM fun (d, j) => do
        return responses (← prove ⟨ballot, id, .selection j.toUInt64⟩ key d)) = .ok ps ∧
      (encodeAll ps).size ≤ (9 + 91 * (bound + 1)) * xs.length := by
  induction xs with
  | nil => exact ⟨[], rfl, by simp [encodeAll_nil]⟩
  | cons x xs ih =>
    obtain ⟨ps, made, size⟩ := ih
    obtain ⟨rs, ok, small⟩ := emit_one x.1 ⟨ballot, id, .selection x.2.toUInt64⟩ hk
    refine ⟨responses rs :: ps, ?_, ?_⟩
    · rw [List.mapM_cons, made]
      simp only [ok, Bind.bind, Except.bind, pure, Except.pure]
    · rw [encodeAll_cons, ByteArray.size_append, List.length_cons, Nat.mul_succ]
      omega

-- Five array heads and the contest token contribute at most 5 × 9 + 73 bytes.
private theorem built_size (s : ContestShape)
    (ballot : Digest) {key : Nat} (hk : member key = true)
    (draws : ContestRandomness.Contest .int4096 s) :
    ∃ value, buildPart s ballot key draws = .ok value ∧
      (encode value).size ≤ 118 + 1051 * s.columns +
        (9 + 91 * (s.bound + 1)) * s.columns +
        (if ContestRandomness.needsLimit s then 9 + 91 * (s.votesAllowed + 1) else 0) := by
  obtain ⟨proofs, made, small⟩ := selection_bytes draws.columns.zipIdx ballot s.id hk
  have limits : ∃ ls, (match draws.limit with
      | none => (pure ([] : List Value) : Check (List Value))
      | some d => do pure [responses (← prove ⟨ballot, s.id, .limit⟩ key d)]) = .ok ls ∧
      (encodeAll ls).size ≤ (if ContestRandomness.needsLimit s then
          9 + 91 * (s.votesAllowed + 1) else 0) := by
    rw [← draws.presence]
    cases draws.limit with
    | none => exact ⟨[], rfl, by simp [encodeAll_nil]⟩
    | some d =>
      obtain ⟨rs, ok, size⟩ := emit_one d ⟨ballot, s.id, .limit⟩ hk
      refine ⟨[responses rs], ?_, ?_⟩
      · simp only [ok, Bind.bind, Except.bind, pure, Except.pure]
      · simpa [encodeAll_cons, encodeAll_nil] using size
  obtain ⟨ls, ready, length⟩ := limits
  let col := fun (d : ContestRandomness.Draw .int4096 s.bound) =>
    ciphertext (int4096.lifted key d.nonce.val d.mark)
  have cs := list_bytes draws.columns col 1051 (by
    intro d
    unfold col ciphertext
    exact Nat.le_trans (pair_size _ _) (by rw [point_size, point_size]; decide))
  refine ⟨.array [.text s.id.val, .array (draws.columns.map col), .array proofs, .array ls, .array []],
    ?_, ?_⟩
  · simp only [buildPart, List.zipIdx_map, List.mapM_map, List.map_map, Function.comp_def,
      Prod.map, id_eq, ← prove.eq_1]
    simp only [liftedDraw_eq]
    rw [made]
    cases h : draws.limit with
    | none =>
      rw [h] at ready
      cases ready
      rfl
    | some d =>
      rw [h] at ready
      obtain ⟨rs, ok, eq⟩ := step_ok ready
      cases eq
      simp only [ok, Bind.bind, Except.bind, pure, Except.pure, col]
  · simp only [encode_array, encodeAll_cons, encodeAll_nil, ByteArray.size_append,
      ByteArray.size_empty, List.length_cons, List.length_nil, Nat.reduceAdd]
    have := token_bound s.id
    have := head_bound 4 5
    have := head_bound 4 (draws.columns.map col).length
    have := head_bound 4 proofs.length
    have := head_bound 4 ls.length
    have := head_bound 4 0
    rw [List.length_zipIdx, draws.count] at small
    rw [draws.count] at cs
    omega

private theorem built_bytes {s : ContestShape} {b : Budget} (f : Fits s b)
    (ballot : Digest) {key : Nat} (hk : member key = true)
    (draws : ContestRandomness.Contest .int4096 s) :
    ∃ value, buildPart s ballot key draws = .ok value ∧
      (encode value).size ≤ BallotPart.maxBytes := by
  obtain ⟨value, built, small⟩ := built_size s ballot hk draws
  refine ⟨value, built, ?_⟩
  have cap : ContestRandomness.cost s ≤ 16640 := Nat.le_trans f.work f.cap
  unfold ContestRandomness.cost at cap
  unfold BallotPart.maxBytes
  simp only [Nat.mul_add, Nat.add_mul, Nat.mul_assoc, Nat.mul_left_comm s.columns 2,
    Nat.mul_comm s.bound s.columns] at small cap
  split at small <;> split at cap <;> first | contradiction | omega

/-- A binary column contributes one ciphertext and two response pairs.
    When present, the aggregate proof has at most one pair per column. -/
theorem built_bytes_binary {shape : ContestShape} {budget : Budget} {ballot : Digest}
    {key : Nat} {seed : Nonce.Seed} {marks : List Nat} {raw : Bytes}
    (binary : shape.bound = 1) (ok : sealPart shape budget ballot key seed marks = .ok raw) :
    0 < raw.size ∧ raw.size ≤ 127 + 1333 * shape.columns := by
  unfold sealPart at ok
  obtain ⟨u, pre, ok⟩ := step_ok ok
  cases u
  split at ok
  · rename_i draws _
    obtain ⟨value, built, ok⟩ := step_ok ok
    obtain ⟨_, _, ok⟩ := step_ok ok
    cases ok
    obtain ⟨other, made, small⟩ := built_size shape ballot (preflight_member pre) draws
    have eq := Except.ok.inj (made.symm.trans built)
    subst other
    refine ⟨size_encode_pos _, ?_⟩
    simp only [ContestRandomness.needsLimit, binary, Nat.mul_one] at small
    split at small
    · rename_i h
      simp only [Bool.and_eq_true, decide_eq_true_eq] at h
      omega
    · omega
  · cases ok

/-- Successful construction for all legal inputs within the arithmetic
    budget, except for the explicit zero draws rejected by local policy.
    No prover, encoder, preflight or verifier success is assumed. -/
theorem sealPart_exists {s : ContestShape} {b : Budget} {ballot : Digest}
    {key : Nat} {seed : Nonce.Seed} {marks : List Nat}
    (f : Fits s b) (hk : member key = true) (key_ne : key ≠ 1)
    (safe : SafeDraws ⟨seed, ballot, s.id⟩ s)
    (length : marks.length = s.columns) (valid : ∀ m ∈ marks, m ≤ s.bound)
    (total : s.ranked = false → marks.sum ≤ s.votesAllowed) :
    ∃ raw, sealPart s b ballot key seed marks = .ok raw := by
  have pre : preflight s b key = .ok () := by
    simp only [preflight, checkDimensions, require, f.text, f.cols, f.bound, f.votes, f.rank, f.within, f.bounded.1,
      f.votesFit, f.work, f.bounded.2.2, Profile.PublicProof.publicMember, hk, bne_iff_ne.mpr key_ne,
      beq_self_eq_true, decide_true, Bool.true_and, ite_true, Bind.bind, Except.bind]
  obtain ⟨draws, prepared⟩ := ContestRandomness.prepare_exists f rfl safe length valid total
  obtain ⟨value, built, small⟩ := built_bytes f ballot hk draws
  refine ⟨encode value, ?_⟩
  simp only [sealPart, pre, prepared, built, require, small, decide_true, ite_true,
    Bind.bind, Except.bind, pure, Except.pure]

end SafeVote.Format2.ContestProof
