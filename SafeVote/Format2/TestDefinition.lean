import SafeVote.Format2.Definition
import SafeVote.Format2.WebAuthnPolicy

/-! A self-contained, synthetic election for the developer rehearsal.
    All authority keys arrive from fresh platform signers. -/
namespace SafeVote.Format2.TestDefinition
open Profile Cbor

private def row (key : Bytes) : Authorities.SigKey := ⟨Token.of "mldsa65-p384",key⟩
private def record (key : Bytes) : Authorities.SigKey := ⟨Token.of "mldsa65-p384-slh192s",key⟩

private def authorities (keys : List Bytes) : Check Authorities.Block := do
  let [ir,ic,rr,rc,intake,wr,wc,ar,ac,er,ec,br,bc] := keys | throw "invalid-wire"
  return ⟨⟨row ir,record ic⟩,⟨row rr,record rc⟩,⟨"log.example/lock",row intake⟩,
    [⟨"witness.example/review",row wr,record wc⟩],1,[⟨row ar,record ac⟩],1,2,
    [⟨1,row er,record ec,Token.of "east"⟩,⟨2,row br,record bc,Token.of "west"⟩]⟩

private def english (s : String) : Value := .array [.array [.text "en",.text s]]
private def choice (id label : String) : Value :=
  .array [.text id,.text "choice",.array [],.array [],english label,.array []]

private def style (id a b : String) : Value :=
  .array [.text id,.array [.text "ward"],.array [],.array [.text "en"],
    .array [.array [.text "city",.array [.text a,.text b]]],.array []]

structure Schedule where
  opens : UInt64
  closes : UInt64
  publicUntil : UInt64
  archiveUntil : UInt64

inductive CredentialProfile where
  | hybrid
  | mixedTest

private def encodeWith (title question : String) (schedule : Option Schedule) (keys : List Bytes)
    (profile : CredentialProfile) (openCount : Bool) :
    Check Bytes := do
  let (date, times) ← match schedule with
    | none => pure ("2026-01-01", (⟨10,20,30,40⟩ : Schedule))
    | some s => do
      require (20 < s.opens && s.opens < s.closes && s.closes ≤ s.publicUntil &&
        s.publicUntil ≤ s.archiveUntil && s.archiveUntil ≤ 9007199254740991) "definition.invalid"
      pure ("unspecified", s)
  let a ← authorities keys
  let (path,group,shuffle) : Value × Value × Value := if openCount then
    (.text "open",.array [.text "city-mix"],.array [.text "tw-rows"])
    else (.text "sum",.array [],.array [])
  let contest : Value := .array [.text "city",.text "measure",
    english question,.text "ward",.text "plurality",
    .uint 1,.uint 0,.uint 0,.uint 1,.array [choice "yes" "Yes",choice "no" "No"],
    .array [],.text "dl",path,group,shuffle,.array [.text "plurality",.array []],
    .array [],.array []]
  let (allowed,externalIds) : Value × Value := match profile with
    | .hybrid => (.array [.text "voter-hybrid"], .array [])
    | .mixedTest =>
      let (kind,ref) := WebAuthnPolicy.marker WebAuthnPolicy.testPin
      (.array [.text "voter-hybrid",.text "webauthn-es256"], .array [.array [.text kind,.text ref]])
  let policy : Value := .array [.text "reissue",.array [],.text "auto",.array [],
    .array [.text "draft-check"],.array [.uint 0,.uint 0],.uint 1,.array [],
    allowed,.uint 1,.array [.uint times.publicUntil,.uint times.archiveUntil],
    .array [.uint 1,.uint 2,.uint 2,.uint 3,.uint 0],.array []]
  return Cbor.encode (.array [.text "sv2",.text SuiteSpec.int4096.id.val,.text "test",
    .array [.uint 1,.array []],
    .array [.text "town",english title,.text "local",.text date,
      .uint times.opens,.uint times.closes,.array []],
    .array [.array [.text "ward",.text "district",english "Ward",.array [],.array []]],
    .array [],.array [],.array [contest],.array [style "west" "no" "yes",style "east" "yes" "no"],
    Authorities.codec.enc a,policy,externalIds])

/-- The manual rehearsal keeps its historical bytes. Scheduled runs supply
    absolute seconds only, without asserting a local calendar date. -/
def encode (title question : String) (schedule : Option Schedule) (keys : List Bytes)
    (profile : CredentialProfile := .hybrid) : Check Bytes :=
  encodeWith title question schedule keys profile false

/-- Manual integer rehearsal with one two-option contest and a witnessed shuffle. -/
def encodeOpen (title question : String) (keys : List Bytes) : Check Bytes :=
  encodeWith title question none keys .hybrid true

end SafeVote.Format2.TestDefinition
