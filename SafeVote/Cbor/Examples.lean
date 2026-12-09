import SafeVote.Cbor.Codec

/-! # Example structures

Structures taken from the draft schema of format 2 (`docs/spec/schema.cddl`): a
definition cut down to five of its fields, with nested records, lists, tokens,
enumerations and text in several languages; the header of a ballot, with
digests of fixed length; a credential, with a field that may be absent; and a
row that is one of the three. They show the codec layer at work and are not the
format, which is still a draft. Every law below comes from the combinators;
what is written by hand is the tuple each structure stands for.

The schema gives most lists and strings no greatest length. The bounds below are
this file's own. -/

namespace SafeVote.Cbor.Example

open Codec

/-- `digest = bstr .size 32` -/
abbrev Digest : Type := { b : ByteArray // b.size = 32 }

/-- `[tag, str]`: words, and the BCP 47 tag of the language they are in. -/
structure Localized where
  tag : Text 35
  str : Text 1024

def Localized.codec : Codec Localized :=
  (record (.field (text 35) (.field (text 1024) .nil))).iso
    (fun t => ⟨t.1, t.2.1⟩) (fun x => (x.tag, x.str, ()))

/-- `i18n = [+ [tag, str]]`: a text in each language it is given in. -/
abbrev I18n : Type := { xs : List Localized // 1 ≤ xs.length ∧ xs.length ≤ 64 }

def I18n.codec : Codec I18n := list Localized.codec 1 64

/-- The kinds of external identifier. -/
inductive ExternalType where
  | fips | ocdId | stateLevel | localLevel | nationalLevel | other
  deriving DecidableEq

def ExternalType.name : ExternalType → String
  | .fips => "fips"
  | .ocdId => "ocd-id"
  | .stateLevel => "state-level"
  | .localLevel => "local-level"
  | .nationalLevel => "national-level"
  | .other => "other"

def ExternalType.codec : Codec ExternalType :=
  enumeration [.fips, .ocdId, .stateLevel, .localLevel, .nationalLevel, .other] ExternalType.name

/-- `extid = [etype, value]`: the name another system knows a thing by. -/
structure ExternalId where
  etype : ExternalType
  value : Text 256

def ExternalId.codec : Codec ExternalId :=
  (record (.field ExternalType.codec (.field (text 256) .nil))).iso
    (fun t => ⟨t.1, t.2.1⟩) (fun x => (x.etype, x.value, ()))

/-- `extids = [* extid]` -/
abbrev ExternalIds : Type := { xs : List ExternalId // 0 ≤ xs.length ∧ xs.length ≤ 16 }

def ExternalIds.codec : Codec ExternalIds := list ExternalId.codec 0 16

/-- `party = [id, name, abbreviation, externalIds]` -/
structure Party where
  id : Token
  name : I18n
  abbreviation : I18n
  externalIds : ExternalIds

def Party.codec : Codec Party :=
  (record (.field token (.field I18n.codec (.field I18n.codec
    (.field ExternalIds.codec .nil))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1⟩)
    (fun x => (x.id, x.name, x.abbreviation, x.externalIds, ()))

/-- `election-meta = [id, name, etype, date, opens, closes, externalIds]` -/
structure ElectionMeta where
  id : Token
  name : I18n
  etype : Text 64
  date : Text 32
  opens : UInt64
  closes : UInt64
  externalIds : ExternalIds

def ElectionMeta.codec : Codec ElectionMeta :=
  (record (.field token (.field I18n.codec (.field (text 64) (.field (text 32)
    (.field uint64 (.field uint64 (.field ExternalIds.codec .nil)))))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1, t.2.2.2.2.2.1, t.2.2.2.2.2.2.1⟩)
    (fun x => (x.id, x.name, x.etype, x.date, x.opens, x.closes, x.externalIds, ()))

/-- `mode: ("live" / "test")` -/
inductive Mode where
  | live | test
  deriving DecidableEq

def Mode.codec : Codec Mode :=
  enumeration [.live, .test] fun
    | .live => "live"
    | .test => "test"

/-- A definition cut down to `[format, suiteId, mode, election, parties]`. The
    format is always `"sv2"`, so the structure has no field for it. -/
structure Definition where
  suiteId : Token
  mode : Mode
  election : ElectionMeta
  parties : { xs : List Party // 0 ≤ xs.length ∧ xs.length ≤ 1024 }

def Definition.codec : Codec Definition :=
  (record (.field (enumeration [()] fun _ => "sv2") (.field token (.field Mode.codec
    (.field ElectionMeta.codec (.field (list Party.codec 0 1024) .nil)))))).iso
    (fun t => ⟨t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1⟩)
    (fun x => ((), x.suiteId, x.mode, x.election, x.parties, ()))

/-- `sig = [sigtype, value]` -/
structure Signature where
  sigtype : Token
  value : { b : ByteArray // b.size ≤ 8192 }

def Signature.codec : Codec Signature :=
  (record (.field token (.field (bytesUpTo 8192) .nil))).iso
    (fun t => ⟨t.1, t.2.1⟩) (fun x => (x.sigtype, x.value, ()))

/-- `[contestId, partDigest]`: one part of a ballot, named by its digest. -/
structure Part where
  contestId : Token
  partDigest : Digest

def Part.codec : Codec Part :=
  (record (.field token (.field (bytes 32) .nil))).iso
    (fun t => ⟨t.1, t.2.1⟩) (fun x => (x.contestId, x.partDigest, ()))

/-- The header of a ballot without its voter tag:
    `[context, handle, credentialId, revision, styleId, parts, signature]`. -/
structure BallotHeader where
  context : Digest
  handle : Digest
  credentialId : Digest
  revision : UInt64
  styleId : Token
  parts : { xs : List Part // 1 ≤ xs.length ∧ xs.length ≤ 512 }
  signature : Signature

def BallotHeader.codec : Codec BallotHeader :=
  (record (.field (bytes 32) (.field (bytes 32) (.field (bytes 32) (.field uint64
    (.field token (.field (list Part.codec 1 512) (.field Signature.codec .nil)))))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1, t.2.2.2.2.2.1, t.2.2.2.2.2.2.1⟩)
    (fun x => (x.context, x.handle, x.credentialId, x.revision, x.styleId, x.parts,
      x.signature, ()))

/-- `credential = [credentialId, ctype, pub, rpIdHash: opt<oct32>]` -/
structure Credential where
  credentialId : Digest
  ctype : Token
  pub : { b : ByteArray // b.size ≤ 8192 }
  rpIdHash : Option Digest

def Credential.codec : Codec Credential :=
  (record (.field (bytes 32) (.field token (.field (bytesUpTo 8192)
    (.field (option (bytes 32)) .nil))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1⟩)
    (fun x => (x.credentialId, x.ctype, x.pub, x.rpIdHash, ()))

/-- A row: one of three kinds. -/
inductive Row where
  | definition (definition : Definition)
  | ballotHeader (header : BallotHeader)
  | credential (credential : Credential)

/-- `["definition", 1, body]`, `["ballot-header", 1, body]` or `["credential", 1, body]`. -/
def Row.codec : Codec Row :=
  (rows (.or (.one "definition" 1 Definition.codec)
    (.or (.one "ballot-header" 1 BallotHeader.codec) (.one "credential" 1 Credential.codec)))).iso
    (fun
      | .inl d => .definition d
      | .inr (.inl h) => .ballotHeader h
      | .inr (.inr c) => .credential c)
    (fun
      | .definition d => .inl d
      | .ballotHeader h => .inr (.inl h)
      | .credential c => .inr (.inr c))
    (by intro row; cases row <;> rfl)
    (by intro sum; rcases sum with _ | _ | _ <;> rfl)

/-- A row within the limits reads back from its own bytes. -/
example {limits : Limits} (hlimit : limits.size < 2 ^ 64) (row : Row)
    (hdepth : (Row.codec.enc row).depth ≤ limits.depth)
    (hsize : (Row.codec.encode row).size ≤ limits.size) :
    Row.codec.decode limits (Row.codec.encode row) = .ok row :=
  Row.codec.decode_encode hlimit row hdepth hsize

/-- Bytes that read as a row are the bytes of that row, so their digest names it. -/
example {limits : Limits} {bs : ByteArray} {row : Row}
    (h : Row.codec.decode limits bs = .ok row) : bs = Row.codec.encode row :=
  Row.codec.encode_of_decode h

/-! The conventions of chapter 2, on small values. -/

/-- A boolean is 0 or 1 and nothing else. -/
example : bool.enc true = .uint 1 := rfl
example : bool.dec (.uint 2) = .error .outOfRange := rfl

/-- An optional value is an array of no item or one. -/
example : (option bool).enc none = .array [] := rfl
example : (option bool).enc (some false) = .array [.uint 0] := rfl
example : (option bool).dec (.array [.uint 0, .uint 0]) = .error .wrongLength := rfl

/-- An enumeration is one of its names. -/
example : ExternalType.codec.enc .ocdId = .text "ocd-id" := rfl
example : ExternalType.codec.dec (.text "zip") = .error .unknownValue := rfl

/-- A token has no space, and text has no control character. -/
example : token.dec (.text "ballot header") = .error .token := rfl
example : (text 64).dec (.text "a\u0007b") = .error .controlChar := rfl
example : (text 2).dec (.text "abc") = .error .wrongLength := rfl

/-- A row of a type no kind has, of a known type in a version no kind has, and
    of a type that is not a token. -/
example : Row.codec.dec (.array [.text "receipt", .uint 1, .array []]) =
    .error .unknownRow := rfl
example : Row.codec.dec (.array [.text "definition", .uint 2, .array []]) =
    .error .unknownRow := rfl
example : Row.codec.dec (.array [.text "ballot header", .uint 1, .array []]) =
    .error .token := rfl

end SafeVote.Cbor.Example
