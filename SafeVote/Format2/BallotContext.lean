import SafeVote.Format2.ElectionContext
import SafeVote.Format2.DraftBallot

/-! # From authenticated integer-suite inputs to a ballot snapshot
    (§§3.2–3.3). No log, credential or ceremony is authenticated here.
    The caller supplies the actual ordered amendment prefix at this position. -/

namespace SafeVote.Format2.BallotContext
open ElectionContext ContestProof Profile Cbor

structure History where
  definitionDigest : Digest
  rollHeadDigest : Digest
  ceremonyHash : Digest
  keys : Keys
  amendments : List Digest
  fits : amendments.length < 2^64

def History.code (h : History) : Digest :=
  election h.definitionDigest h.rollHeadDigest h.ceremonyHash h.keys

def History.keyInput (h : History) : Bytes :=
  keysInput (roll (definition h.definitionDigest) h.rollHeadDigest) h.ceremonyHash h.keys

structure Request where
  history : History
  version : UInt64
  style : BallotStyle
  handle : Digest
  credentialId : Digest
  revision : UInt64

def Request.binding (r : Request) : BallotHeader.Binding :=
  ⟨state r.history.code r.history.amendments, r.handle, r.credentialId, r.revision, r.style.id⟩

/-- One set of checked key bytes determines both the encryption key and
    election code. The same amendment prefix determines the index and H_A. -/
def Request.snapshot (r : Request) : DraftBallot.Snapshot :=
  ⟨SuiteSpec.int4096, r.version, r.history.code, r.history.amendments.length.toUInt64,
    r.history.keys.joint, r.style, r.binding⟩

theorem Request.state_eq (r : Request) :
    r.snapshot.state.toNat = r.history.amendments.length := by
  change r.history.amendments.length.toUInt64.toNat = _
  rw [UInt64.toNat_ofNat', Nat.mod_eq_of_lt r.history.fits]

def Request.scope (r : Request) (contest : Token) (purpose : Purpose) : Scope :=
  ⟨r.binding.digest, contest, purpose⟩

/-- The possible collision sites between two actual computations. -/
def Request.inputs (r : Request) : List Bytes :=
  r.binding.input :: r.history.keyInput :: stateInputs r.history.code r.history.amendments

/-- For a given amendment index, changing the joint key while preserving
    H_B would exhibit a SHA-256 collision in these two context chains. -/
theorem digest_fixes_key {x y : Request} (index : x.snapshot.state = y.snapshot.state)
    (bound : (Cbor.encode x.binding.fields).size < 2^64)
    (same : x.binding.digest = y.binding.digest) :
    x.snapshot.key = y.snapshot.key ∨ Log.CollideIn x.inputs y.inputs := by
  have length : x.history.amendments.length = y.history.amendments.length := by
    rw [← x.state_eq, ← y.state_eq, index]
  by_cases eq : x.binding.input = y.binding.input
  · have step := congrArg BallotHeader.Binding.amendment (BallotHeader.Binding.input_injective bound eq)
    rcases state_fixes_key (d := x.history.definitionDigest) (d' := y.history.definitionDigest)
      (r := x.history.rollHeadDigest) (r' := y.history.rollHeadDigest)
      (c := x.history.ceremonyHash) (c' := y.history.ceremonyHash)
      (k := x.history.keys) (k' := y.history.keys) length step with key | collision | collision
    · exact .inl key
    · exact .inr ⟨_, List.mem_cons_of_mem _ List.mem_cons_self, _,
        List.mem_cons_of_mem _ List.mem_cons_self, collision⟩
    · exact .inr (collision.mono
        (fun _ h => List.mem_cons_of_mem _ (List.mem_cons_of_mem _ h))
        (fun _ h => List.mem_cons_of_mem _ (List.mem_cons_of_mem _ h)))
  · exact .inr ⟨_, List.mem_cons_self, _, List.mem_cons_self, eq, Subtype.mk.inj same⟩

attribute [local irreducible] BallotHeader.Binding.digest

/-- The selection and limit layouts do not include the key as a separate
    field. Equal transcript bytes at the same state index pin it through
    the ballot digest, subject to the explicit collision alternative. -/
theorem proof_input_fixes_key {x y : Request} {ix iy : Token} {px py : Purpose}
    {a b : Cipher} {n m : UInt64} {r t : List Bytes}
    (index : x.snapshot.state = y.snapshot.state)
    (bound : (Cbor.encode x.binding.fields).size < 2^64)
    (ha : a.a < p ∧ a.b < p) (hb : b.a < p ∧ b.b < p)
    (size : (Cbor.encode ((x.scope ix px).fields a n r)).size < 2^64)
    (same : (x.scope ix px).input a n r = (y.scope iy py).input b m t) :
    x.snapshot.key = y.snapshot.key ∨ Log.CollideIn x.inputs y.inputs :=
  by
    have fixed := Scope.input_fixes (x := x.scope ix px) (y := y.scope iy py)
      (r := r) (t := t) (n := n) (m := m) ha hb size same
    have digest : x.binding.digest = y.binding.digest := congrArg Scope.ballot fixed.1
    exact digest_fixes_key (x := x) (y := y) index bound digest

end SafeVote.Format2.BallotContext
