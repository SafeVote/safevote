-------------------------------- MODULE intake --------------------------------

EXTENDS Integers, Sequences, FiniteSets, TLC, Apalache, Variants

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: ((Int, Int, Str, Int, Str) => { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
*)
row(s_1372, t_1372, v_1372, r_1372, b_1372) ==
  [slot |-> s_1372,
    time |-> t_1372,
    voter |-> v_1372,
    revision |-> r_1372,
    ballot |-> b_1372]

(*
  @type: ((Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => { conn: Int, packet: { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str } });
*)
job(c_1384, p_1384) == [conn |-> c_1384, packet |-> p_1384]

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
Unsigned == Variant("Unsigned", [tag |-> "UNIT"])

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
BadProof == Variant("BadProof", [tag |-> "UNIT"])

VARIABLE
  (*
    @type: Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
  *)
  intake_intakeProtocol_log

VARIABLE
  (*
    @type: Bool;
  *)
  intake_intakeProtocol_frozen

VARIABLE
  (*
    @type: None({ tag: Str }) | Some(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  intake_intakeProtocol_terminal

(*
  @type: (() => None({ tag: Str }) | Some(a));
*)
intake_intakeProtocol_None == Variant("None", [tag |-> "UNIT"])

VARIABLE
  (*
    @type: Bool;
  *)
  intake_intakeProtocol_ended

VARIABLE
  (*
    @type: Int;
  *)
  intake_intakeProtocol_now

VARIABLE
  (*
    @type: Set({ conn: Int, packet: { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str } });
  *)
  intake_intakeProtocol_inflight

VARIABLE
  (*
    @type: Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str });
  *)
  intake_intakeProtocol_reply

(*
  @type: (() => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
*)
intake_intakeProtocol_Quiet == Variant("Quiet", [tag |-> "UNIT"])

VARIABLE
  (*
    @type: Set({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
  *)
  intake_intakeProtocol_issued

VARIABLE
  (*
    @type: Bool;
  *)
  intake_intakeProtocol_deadlineSeen

VARIABLE
  (*
    @type: Bool;
  *)
  intake_intakeProtocol_admittedLate

(*
  @type: (() => Int);
*)
intake_intakeProtocol_HORIZON == 4

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str, Int) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
intake_intakeProtocol_stored(intake_intakeProtocol_rows_2671, intake_intakeProtocol_voter_2671,
intake_intakeProtocol_revision_2671) ==
  (LET (*
    @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  __QUINT_LAMBDA2(__quint_var0, __QUINT_LAMBDA1) ==
    IF LET (*
      @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
    *)
    __QUINT_LAMBDA0(intake_intakeProtocol_c_2669) ==
      intake_intakeProtocol_c_2669["voter"] = intake_intakeProtocol_voter_2671
        /\ intake_intakeProtocol_c_2669["revision"]
          = intake_intakeProtocol_revision_2671
    IN
    __QUINT_LAMBDA0(__QUINT_LAMBDA1)
    THEN Append(__quint_var0, __QUINT_LAMBDA1)
    ELSE __quint_var0
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA2, <<>>, intake_intakeProtocol_rows_2671))

(*
  @type: ((Str) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_Refuse(intake_intakeProtocol___RefuseParam_2645) ==
  Variant("Refuse", intake_intakeProtocol___RefuseParam_2645)

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
intake_intakeProtocol_Unsigned == Variant("Unsigned", [tag |-> "UNIT"])

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
intake_intakeProtocol_Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_Again(intake_intakeProtocol___AgainParam_2639) ==
  Variant("Again", intake_intakeProtocol___AgainParam_2639)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str) => Int);
*)
intake_intakeProtocol_latestRevision(intake_intakeProtocol_rows_2701, intake_intakeProtocol_voter_2701) ==
  (LET (*
    @type: ((Int, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Int);
  *)
  __QUINT_LAMBDA3(intake_intakeProtocol_m_2699, intake_intakeProtocol_c_2699) ==
    IF intake_intakeProtocol_c_2699["voter"] = intake_intakeProtocol_voter_2701
      /\ intake_intakeProtocol_c_2699["revision"] > intake_intakeProtocol_m_2699
    THEN intake_intakeProtocol_c_2699["revision"]
    ELSE intake_intakeProtocol_m_2699
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA3, 0, intake_intakeProtocol_rows_2701))

(*
  @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_Verify == Variant("Verify", [tag |-> "UNIT"])

(*
  @type: (() => Set(Str));
*)
intake_intakeProtocol_VOTERS == { "alice", "bob" }

(*
  @type: (() => Int);
*)
intake_intakeProtocol_START == 1

(*
  @type: (() => Int);
*)
intake_intakeProtocol_STOP == 3

(*
  @type: (() => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
*)
intake_intakeProtocol_Verifying == Variant("Verifying", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
*)
intake_intakeProtocol_Receipt(intake_intakeProtocol___ReceiptParam_52) ==
  Variant("Receipt", intake_intakeProtocol___ReceiptParam_52)

(*
  @type: ((Str) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
*)
intake_intakeProtocol_Refused(intake_intakeProtocol___RefusedParam_58) ==
  Variant("Refused", intake_intakeProtocol___RefusedParam_58)

(*
  @type: ((Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str })) => Set({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
intake_intakeProtocol_receipts(intake_intakeProtocol_o_234) ==
  CASE VariantTag(intake_intakeProtocol_o_234) = "Receipt"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Set({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA8(intake_intakeProtocol_c_229) ==
        {intake_intakeProtocol_c_229}
      IN
      __QUINT_LAMBDA8((VariantGetUnsafe("Receipt", intake_intakeProtocol_o_234)))
    [] OTHER
      -> (LET (*
        @type: ((b) => Set({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA9(intake_intakeProtocol___232) == {}
      IN
      __QUINT_LAMBDA9({}))

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
intake_intakeProtocol_BadProof == Variant("BadProof", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_Admit(intake_intakeProtocol___AdmitParam_2633) ==
  Variant("Admit", intake_intakeProtocol___AdmitParam_2633)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str })) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
intake_intakeProtocol_rowsAfter(intake_intakeProtocol_rows_2970, intake_intakeProtocol_v_2970) ==
  CASE VariantTag(intake_intakeProtocol_v_2970) = "Admit"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA10(intake_intakeProtocol_c_2965) ==
        Append(intake_intakeProtocol_rows_2970, intake_intakeProtocol_c_2965)
      IN
      __QUINT_LAMBDA10((VariantGetUnsafe("Admit", intake_intakeProtocol_v_2970)))
    [] OTHER
      -> (LET (*
        @type: ((c) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA11(intake_intakeProtocol___2968) ==
        intake_intakeProtocol_rows_2970
      IN
      __QUINT_LAMBDA11({}))

(*
  @type: (() => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
*)
intake_intakeProtocol_NoReturn == Variant("NoReturn", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
*)
intake_intakeProtocol_Latest(intake_intakeProtocol___LatestParam_64) ==
  Variant("Latest", intake_intakeProtocol___LatestParam_64)

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
*)
sameTracker(a_2503, b_2503) ==
  (a_2503["voter"] = b_2503["voter"] /\ a_2503["revision"] = b_2503["revision"])
    /\ a_2503["ballot"] = b_2503["ballot"]

(*
  @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_emptyBoard ==
  [error |-> "", count |-> 0, lastTime |-> 0, effective |-> SetAsFun({})]

(*
  @type: (((Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str) => Int);
*)
intake_intakeProtocol_nextRevision(intake_intakeProtocol_effective_2340, intake_intakeProtocol_voter_2340) ==
  IF intake_intakeProtocol_voter_2340
    \in DOMAIN intake_intakeProtocol_effective_2340
  THEN intake_intakeProtocol_effective_2340[intake_intakeProtocol_voter_2340][
    "revision"
  ]
    + 1
  ELSE 1

(*
  @type: ((d) => None({ tag: Str }) | Some(d));
*)
intake_intakeProtocol_Some(intake_intakeProtocol___SomeParam_2288) ==
  Variant("Some", intake_intakeProtocol___SomeParam_2288)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
*)
intake_intakeProtocol_Exported(intake_intakeProtocol___ExportedParam_74) ==
  Variant("Exported", intake_intakeProtocol___ExportedParam_74)

(*
  @type: (() => None({ tag: Str }) | Some(e));
*)
None == Variant("None", [tag |-> "UNIT"])

(*
  @type: (() => Set(Int));
*)
intake_intakeProtocol_CONNECTIONS == { 1, 2 }

(*
  @type: (() => Set(Str));
*)
intake_intakeProtocol_STRANGERS == {"mallory"}

(*
  @type: (() => Int);
*)
intake_intakeProtocol_MAX_REVISION == 3

(*
  @type: (() => Set(Str));
*)
intake_intakeProtocol_BALLOTS == { "x", "y" }

(*
  @type: (() => Set(Str));
*)
intake_intakeProtocol_FLAWED == {"x"}

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
*)
intake_intakeProtocol_sameTracker(intake_intakeProtocol_a_2503, intake_intakeProtocol_b_2503) ==
  (intake_intakeProtocol_a_2503["voter"] = intake_intakeProtocol_b_2503["voter"]
      /\ intake_intakeProtocol_a_2503["revision"]
        = intake_intakeProtocol_b_2503["revision"])
    /\ intake_intakeProtocol_a_2503["ballot"]
      = intake_intakeProtocol_b_2503["ballot"]

(*
  @type: ((Str, Int, Str) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
sound(v_1348, r_1348, b_1348) ==
  [voter |-> v_1348, revision |-> r_1348, ballot |-> b_1348, flaw |-> Sound]

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_init ==
  intake_intakeProtocol_log = <<>>
    /\ intake_intakeProtocol_frozen = FALSE
    /\ intake_intakeProtocol_terminal = intake_intakeProtocol_None
    /\ intake_intakeProtocol_ended = FALSE
    /\ intake_intakeProtocol_now = 0
    /\ intake_intakeProtocol_inflight = {}
    /\ intake_intakeProtocol_reply = intake_intakeProtocol_Quiet
    /\ intake_intakeProtocol_issued = {}
    /\ intake_intakeProtocol_deadlineSeen = FALSE
    /\ intake_intakeProtocol_admittedLate = FALSE

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_tick ==
  intake_intakeProtocol_now < intake_intakeProtocol_HORIZON
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now + 1
    /\ intake_intakeProtocol_reply' := intake_intakeProtocol_Quiet
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_ended' := intake_intakeProtocol_ended
    /\ intake_intakeProtocol_inflight' := intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_retried(intake_intakeProtocol_old_2746, intake_intakeProtocol_p_2746) ==
  IF intake_intakeProtocol_p_2746["flaw"] = intake_intakeProtocol_Sound
    /\ intake_intakeProtocol_old_2746["ballot"]
      = intake_intakeProtocol_p_2746["ballot"]
  THEN intake_intakeProtocol_Again(intake_intakeProtocol_old_2746)
  ELSE intake_intakeProtocol_Refuse("revision-conflict")

(*
  @type: (() => { roll: Set(Str), start: Int, stop: Int });
*)
intake_intakeProtocol_RULES ==
  [roll |-> intake_intakeProtocol_VOTERS,
    start |-> intake_intakeProtocol_START,
    stop |-> intake_intakeProtocol_STOP]

(*
  @type: ((Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str })) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
*)
intake_intakeProtocol_replyOf(intake_intakeProtocol_v_217) ==
  CASE VariantTag(intake_intakeProtocol_v_217) = "Verify"
      -> LET (*
        @type: (({ tag: Str }) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA4(intake_intakeProtocol___206) ==
        intake_intakeProtocol_Verifying
      IN
      __QUINT_LAMBDA4((VariantGetUnsafe("Verify", intake_intakeProtocol_v_217)))
    [] VariantTag(intake_intakeProtocol_v_217) = "Admit"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA5(intake_intakeProtocol_c_209) ==
        intake_intakeProtocol_Receipt(intake_intakeProtocol_c_209)
      IN
      __QUINT_LAMBDA5((VariantGetUnsafe("Admit", intake_intakeProtocol_v_217)))
    [] VariantTag(intake_intakeProtocol_v_217) = "Again"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA6(intake_intakeProtocol_c_212) ==
        intake_intakeProtocol_Receipt(intake_intakeProtocol_c_212)
      IN
      __QUINT_LAMBDA6((VariantGetUnsafe("Again", intake_intakeProtocol_v_217)))
    [] VariantTag(intake_intakeProtocol_v_217) = "Refuse"
      -> LET (*
        @type: ((Str) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA7(intake_intakeProtocol_code_215) ==
        intake_intakeProtocol_Refused(intake_intakeProtocol_code_215)
      IN
      __QUINT_LAMBDA7((VariantGetUnsafe("Refuse", intake_intakeProtocol_v_217)))

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
intake_intakeProtocol_readsClock(intake_intakeProtocol_rows_2835, intake_intakeProtocol_p_2835) ==
  intake_intakeProtocol_p_2835["flaw"] /= intake_intakeProtocol_BadProof
    /\ Len((intake_intakeProtocol_stored(intake_intakeProtocol_rows_2835, intake_intakeProtocol_p_2835[
      "voter"
    ], intake_intakeProtocol_p_2835["revision"])))
      = 0

(*
  @type: ((Str) => Bool);
*)
intake_intakeProtocol_status(intake_intakeProtocol_v_479) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  intake_intakeProtocol_newest ==
    intake_intakeProtocol_stored(intake_intakeProtocol_log, intake_intakeProtocol_v_479,
    (intake_intakeProtocol_latestRevision(intake_intakeProtocol_log, intake_intakeProtocol_v_479)))
  IN
  intake_intakeProtocol_reply'
      := (IF ~(intake_intakeProtocol_v_479 \in intake_intakeProtocol_VOTERS)
      THEN intake_intakeProtocol_Refused("unknown-key")
      ELSE IF Len((intake_intakeProtocol_newest)) = 0
      THEN intake_intakeProtocol_NoReturn
      ELSE intake_intakeProtocol_Latest((intake_intakeProtocol_newest)[(0 + 1)]))
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_ended' := intake_intakeProtocol_ended
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_inflight' := intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Str);
*)
receiptStatus(rows_2556, b_2556, t_2556) ==
  IF t_2556["slot"] >= b_2556["count"]
  THEN "outside-close"
  ELSE IF ~(rows_2556[(t_2556["slot"] + 1)]["time"] = t_2556["time"]
    /\ sameTracker(rows_2556[(t_2556["slot"] + 1)], t_2556))
  THEN "slot-conflict"
  ELSE IF sameTracker(b_2556["effective"][t_2556["voter"]], t_2556)
  THEN "counted"
  ELSE "superseded"

(*
  @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_admit(intake_intakeProtocol_b_2448, intake_intakeProtocol_c_2448,
intake_intakeProtocol_roll_2448, intake_intakeProtocol_start_2448, intake_intakeProtocol_stop_2448) ==
  IF intake_intakeProtocol_b_2448["error"] /= ""
  THEN intake_intakeProtocol_b_2448
  ELSE IF ~(intake_intakeProtocol_start_2448
      <= intake_intakeProtocol_c_2448["time"]
    /\ intake_intakeProtocol_c_2448["time"] < intake_intakeProtocol_stop_2448)
  THEN [ intake_intakeProtocol_b_2448 EXCEPT !["error"] = "invalid-receipt" ]
  ELSE IF ~(intake_intakeProtocol_c_2448["slot"]
      = intake_intakeProtocol_b_2448["count"]
    /\ intake_intakeProtocol_b_2448["lastTime"]
      <= intake_intakeProtocol_c_2448["time"])
  THEN [ intake_intakeProtocol_b_2448 EXCEPT !["error"] = "invalid-order" ]
  ELSE IF ~(intake_intakeProtocol_c_2448["voter"]
    \in intake_intakeProtocol_roll_2448)
  THEN [ intake_intakeProtocol_b_2448 EXCEPT !["error"] = "invalid-admission" ]
  ELSE IF intake_intakeProtocol_c_2448["revision"]
    /= intake_intakeProtocol_nextRevision(intake_intakeProtocol_b_2448[
      "effective"
    ], intake_intakeProtocol_c_2448["voter"])
  THEN [ intake_intakeProtocol_b_2448 EXCEPT !["error"] = "revision-conflict" ]
  ELSE [error |-> "",
    count |-> intake_intakeProtocol_b_2448["count"] + 1,
    lastTime |-> intake_intakeProtocol_c_2448["time"],
    effective |->
      LET (*
        @type: (() => (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __quint_var1 == intake_intakeProtocol_b_2448["effective"]
      IN
      LET (*@type: (() => Set(Str)); *) __quint_var2 == DOMAIN __quint_var1 IN
      [
        __quint_var3 \in
          {intake_intakeProtocol_c_2448["voter"]} \union __quint_var2 |->
          IF __quint_var3 = intake_intakeProtocol_c_2448["voter"]
          THEN intake_intakeProtocol_c_2448
          ELSE (__quint_var1)[__quint_var3]
      ]]

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_restart ==
  intake_intakeProtocol_inflight' := {}
    /\ intake_intakeProtocol_reply' := intake_intakeProtocol_Quiet
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_ended' := intake_intakeProtocol_ended
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_freeze ==
  LET (*
    @type: (() => Bool);
  *)
  intake_intakeProtocol_changed ==
    intake_intakeProtocol_terminal /= intake_intakeProtocol_None
      /\ intake_intakeProtocol_terminal
        /= intake_intakeProtocol_Some(intake_intakeProtocol_log)
  IN
  intake_intakeProtocol_frozen'
      := (intake_intakeProtocol_frozen
        \/ intake_intakeProtocol_now >= intake_intakeProtocol_STOP)
    /\ intake_intakeProtocol_ended'
      := (intake_intakeProtocol_ended
        \/ intake_intakeProtocol_now >= intake_intakeProtocol_STOP)
    /\ intake_intakeProtocol_deadlineSeen'
      := (intake_intakeProtocol_deadlineSeen
        \/ intake_intakeProtocol_now >= intake_intakeProtocol_STOP)
    /\ intake_intakeProtocol_terminal'
      := (IF intake_intakeProtocol_now >= intake_intakeProtocol_STOP
        /\ ~intake_intakeProtocol_changed
      THEN intake_intakeProtocol_Some(intake_intakeProtocol_log)
      ELSE intake_intakeProtocol_terminal)
    /\ intake_intakeProtocol_reply'
      := (IF intake_intakeProtocol_now < intake_intakeProtocol_STOP
      THEN intake_intakeProtocol_Refused("still-open")
      ELSE IF intake_intakeProtocol_changed
      THEN intake_intakeProtocol_Refused("frozen-board-changed")
      ELSE intake_intakeProtocol_Exported(intake_intakeProtocol_log))
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_inflight' := intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_freezeInterrupted ==
  intake_intakeProtocol_now >= intake_intakeProtocol_STOP
    /\ intake_intakeProtocol_frozen' := TRUE
    /\ intake_intakeProtocol_ended' := TRUE
    /\ intake_intakeProtocol_deadlineSeen' := TRUE
    /\ intake_intakeProtocol_reply' := intake_intakeProtocol_Quiet
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_inflight' := intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_clockBack ==
  intake_intakeProtocol_now > 0
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now - 1
    /\ intake_intakeProtocol_reply' := intake_intakeProtocol_Quiet
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_ended' := intake_intakeProtocol_ended
    /\ intake_intakeProtocol_inflight' := intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_nothingAfterTheDeadline ==
  ~intake_intakeProtocol_admittedLate

(*
  @type: ((Int) => Bool);
*)
intake_intakeProtocol_storageRollback(intake_intakeProtocol_keep_737) ==
  intake_intakeProtocol_keep_737 < Len(intake_intakeProtocol_log)
    /\ intake_intakeProtocol_log'
      := SubSeq(intake_intakeProtocol_log, (0 + 1), intake_intakeProtocol_keep_737)
    /\ intake_intakeProtocol_frozen' := FALSE
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_None
    /\ intake_intakeProtocol_ended' := FALSE
    /\ intake_intakeProtocol_inflight' := {}
    /\ intake_intakeProtocol_reply' := intake_intakeProtocol_Quiet
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_receiptOnlyForAdmittedSlot ==
  \A intake_intakeProtocol_r_1208 \in intake_intakeProtocol_issued:
    intake_intakeProtocol_r_1208["slot"] < Len(intake_intakeProtocol_log)
      /\ intake_intakeProtocol_log[(intake_intakeProtocol_r_1208["slot"] + 1)]
        = intake_intakeProtocol_r_1208

(*
  @type: (() => Set(Str));
*)
intake_intakeProtocol_SIGNERS ==
  intake_intakeProtocol_VOTERS \union intake_intakeProtocol_STRANGERS

(*
  @type: (() => Set(Int));
*)
intake_intakeProtocol_REVISIONS == 1 .. intake_intakeProtocol_MAX_REVISION

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_slotsContiguous ==
  \A intake_intakeProtocol_i_937 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var4 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var4 = {}
  THEN {}
  ELSE (__quint_var4 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_log[(intake_intakeProtocol_i_937 + 1)]["slot"]
      = intake_intakeProtocol_i_937

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_revisionsInOrder ==
  \A intake_intakeProtocol_v_967 \in intake_intakeProtocol_VOTERS:
    LET (*
      @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
    *)
    intake_intakeProtocol_mine ==
      (LET (*
        @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA15(__quint_var5, __QUINT_LAMBDA14) ==
        IF LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA13(intake_intakeProtocol_c_949) ==
          intake_intakeProtocol_c_949["voter"] = intake_intakeProtocol_v_967
        IN
        __QUINT_LAMBDA13(__QUINT_LAMBDA14)
        THEN Append(__quint_var5, __QUINT_LAMBDA14)
        ELSE __quint_var5
      IN
      ApaFoldSeqLeft(__QUINT_LAMBDA15, <<>>, intake_intakeProtocol_log))
    IN
    \A intake_intakeProtocol_i_964 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var6 == DOMAIN intake_intakeProtocol_mine
    IN
    IF __quint_var6 = {}
    THEN {}
    ELSE (__quint_var6 \union {0}) \ {(Len((intake_intakeProtocol_mine)))}:
      (intake_intakeProtocol_mine)[(intake_intakeProtocol_i_964 + 1)][
        "revision"
      ]
        = intake_intakeProtocol_i_964 + 1

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_onlyTheRoll ==
  \A intake_intakeProtocol_i_980 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var7 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var7 = {}
  THEN {}
  ELSE (__quint_var7 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_log[(intake_intakeProtocol_i_980 + 1)]["voter"]
      \in intake_intakeProtocol_VOTERS

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
intake_intakeProtocol_packetOf(intake_intakeProtocol_c_2721) ==
  [voter |-> intake_intakeProtocol_c_2721["voter"],
    revision |-> intake_intakeProtocol_c_2721["revision"],
    ballot |-> intake_intakeProtocol_c_2721["ballot"],
    flaw |-> intake_intakeProtocol_Sound]

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_insideTheWindow ==
  \A intake_intakeProtocol_i_1170 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var10 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var10 = {}
  THEN {}
  ELSE (__quint_var10 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_START
        <= intake_intakeProtocol_log[(intake_intakeProtocol_i_1170 + 1)]["time"]
      /\ intake_intakeProtocol_log[(intake_intakeProtocol_i_1170 + 1)]["time"]
        < intake_intakeProtocol_STOP
      /\ (intake_intakeProtocol_i_1170 = 0
        \/ intake_intakeProtocol_log[(intake_intakeProtocol_i_1170 - 1 + 1)][
          "time"
        ]
          <= intake_intakeProtocol_log[(intake_intakeProtocol_i_1170 + 1)][
            "time"
          ])

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_frozenBoardFixed ==
  (intake_intakeProtocol_terminal /= intake_intakeProtocol_None
      => intake_intakeProtocol_frozen)
    /\ (intake_intakeProtocol_terminal /= intake_intakeProtocol_None
      => intake_intakeProtocol_terminal
        = intake_intakeProtocol_Some(intake_intakeProtocol_log))
    /\ intake_intakeProtocol_reply
      /= intake_intakeProtocol_Refused("frozen-board-changed")

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_everyRowHasItsReceipt ==
  \A intake_intakeProtocol_i_1219 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var11 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var11 = {}
  THEN {}
  ELSE (__quint_var11 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_log[(intake_intakeProtocol_i_1219 + 1)]
      \in intake_intakeProtocol_issued

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Str);
*)
intake_intakeProtocol_receiptStatus(intake_intakeProtocol_rows_2556, intake_intakeProtocol_b_2556,
intake_intakeProtocol_t_2556) ==
  IF intake_intakeProtocol_t_2556["slot"]
    >= intake_intakeProtocol_b_2556["count"]
  THEN "outside-close"
  ELSE IF ~(intake_intakeProtocol_rows_2556[
      (intake_intakeProtocol_t_2556["slot"] + 1)
    ][
      "time"
    ]
      = intake_intakeProtocol_t_2556["time"]
    /\ intake_intakeProtocol_sameTracker(intake_intakeProtocol_rows_2556[
      (intake_intakeProtocol_t_2556["slot"] + 1)
    ], intake_intakeProtocol_t_2556))
  THEN "slot-conflict"
  ELSE IF intake_intakeProtocol_sameTracker(intake_intakeProtocol_b_2556[
    "effective"
  ][
    intake_intakeProtocol_t_2556["voter"]
  ], intake_intakeProtocol_t_2556)
  THEN "counted"
  ELSE "superseded"

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_statusIsAdmitted ==
  CASE VariantTag(intake_intakeProtocol_reply) = "Latest"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
      *)
      __QUINT_LAMBDA16(intake_intakeProtocol_c_1263) ==
        (intake_intakeProtocol_c_1263["slot"] < Len(intake_intakeProtocol_log)
            /\ intake_intakeProtocol_log[
              (intake_intakeProtocol_c_1263["slot"] + 1)
            ]
              = intake_intakeProtocol_c_1263)
          /\ intake_intakeProtocol_c_1263["revision"]
            = intake_intakeProtocol_latestRevision(intake_intakeProtocol_log, intake_intakeProtocol_c_1263[
              "voter"
            ])
      IN
      __QUINT_LAMBDA16((VariantGetUnsafe("Latest", intake_intakeProtocol_reply)))
    [] OTHER
      -> (LET (*
        @type: ((g) => Bool);
      *)
      __QUINT_LAMBDA17(intake_intakeProtocol___1266) == TRUE
      IN
      __QUINT_LAMBDA17({}))

(*
  @type: (() => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
a1 == sound("alice", 1, "x")

(*
  @type: (() => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
a2 == sound("alice", 2, "x")

(*
  @type: (() => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
a2rival == sound("alice", 2, "y")

(*
  @type: (() => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
b1 == sound("bob", 1, "y")

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_precheck(intake_intakeProtocol_rules_2810, intake_intakeProtocol_rows_2810,
intake_intakeProtocol_p_2810) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  intake_intakeProtocol_old ==
    intake_intakeProtocol_stored(intake_intakeProtocol_rows_2810, intake_intakeProtocol_p_2810[
      "voter"
    ], intake_intakeProtocol_p_2810["revision"])
  IN
  IF ~(intake_intakeProtocol_p_2810["voter"]
    \in intake_intakeProtocol_rules_2810["roll"])
  THEN intake_intakeProtocol_Refuse("unknown-key")
  ELSE IF intake_intakeProtocol_p_2810["flaw"] = intake_intakeProtocol_Unsigned
  THEN intake_intakeProtocol_Refuse("invalid-voter-signature")
  ELSE IF Len((intake_intakeProtocol_old)) > 0
  THEN intake_intakeProtocol_retried((intake_intakeProtocol_old)[(0 + 1)], intake_intakeProtocol_p_2810)
  ELSE IF intake_intakeProtocol_p_2810["revision"]
    /= intake_intakeProtocol_latestRevision(intake_intakeProtocol_rows_2810, intake_intakeProtocol_p_2810[
      "voter"
    ])
      + 1
  THEN intake_intakeProtocol_Refuse("revision-conflict")
  ELSE intake_intakeProtocol_Verify

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_transact(intake_intakeProtocol_rules_2949, intake_intakeProtocol_rows_2949,
intake_intakeProtocol_isFrozen_2949, intake_intakeProtocol_isEnded_2949, intake_intakeProtocol_time_2949,
intake_intakeProtocol_p_2949) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  intake_intakeProtocol_old ==
    intake_intakeProtocol_stored(intake_intakeProtocol_rows_2949, intake_intakeProtocol_p_2949[
      "voter"
    ], intake_intakeProtocol_p_2949["revision"])
  IN
  LET (*
    @type: (() => Int);
  *)
  intake_intakeProtocol_n == Len(intake_intakeProtocol_rows_2949)
  IN
  IF intake_intakeProtocol_p_2949["flaw"] = intake_intakeProtocol_BadProof
  THEN intake_intakeProtocol_Refuse("invalid-contest-proof")
  ELSE IF Len((intake_intakeProtocol_old)) > 0
  THEN intake_intakeProtocol_retried((intake_intakeProtocol_old)[(0 + 1)], intake_intakeProtocol_p_2949)
  ELSE IF ((intake_intakeProtocol_isFrozen_2949
        \/ intake_intakeProtocol_isEnded_2949)
      \/ intake_intakeProtocol_time_2949
        < intake_intakeProtocol_rules_2949["start"])
    \/ intake_intakeProtocol_time_2949
      >= intake_intakeProtocol_rules_2949["stop"]
  THEN intake_intakeProtocol_Refuse("outside-window")
  ELSE IF intake_intakeProtocol_n > 0
    /\ intake_intakeProtocol_time_2949
      < intake_intakeProtocol_rows_2949[(intake_intakeProtocol_n - 1 + 1)][
        "time"
      ]
  THEN intake_intakeProtocol_Refuse("invalid-clock-or-size")
  ELSE IF intake_intakeProtocol_p_2949["revision"]
    /= intake_intakeProtocol_latestRevision(intake_intakeProtocol_rows_2949, intake_intakeProtocol_p_2949[
      "voter"
    ])
      + 1
  THEN intake_intakeProtocol_Refuse("revision-conflict")
  ELSE intake_intakeProtocol_Admit([slot |-> intake_intakeProtocol_n,
    time |-> intake_intakeProtocol_time_2949,
    voter |-> intake_intakeProtocol_p_2949["voter"],
    revision |-> intake_intakeProtocol_p_2949["revision"],
    ballot |-> intake_intakeProtocol_p_2949["ballot"]])

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_replay(intake_intakeProtocol_rows_2473, intake_intakeProtocol_roll_2473,
intake_intakeProtocol_start_2473, intake_intakeProtocol_stop_2473) ==
  (LET (*
    @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
  *)
  __QUINT_LAMBDA12(intake_intakeProtocol_b_2471, intake_intakeProtocol_c_2471) ==
    intake_intakeProtocol_admit(intake_intakeProtocol_b_2471, intake_intakeProtocol_c_2471,
    intake_intakeProtocol_roll_2473, intake_intakeProtocol_start_2473, intake_intakeProtocol_stop_2473)
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA12, (intake_intakeProtocol_emptyBoard), intake_intakeProtocol_rows_2473))

(*
  @type: (() => Bool);
*)
q_init == intake_intakeProtocol_init

(*
  @type: (() => Set({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }));
*)
intake_intakeProtocol_PACKETS ==
  {
    (LET (*
      @type: (() => Str);
    *)
    intake_intakeProtocol_b ==
      intake_intakeProtocol_quintTupledLambdaParam128_141[3]
    IN
    LET (*
      @type: (() => Int);
    *)
    intake_intakeProtocol_r ==
      intake_intakeProtocol_quintTupledLambdaParam128_141[2]
    IN
    LET (*
      @type: (() => Str);
    *)
    intake_intakeProtocol_v ==
      intake_intakeProtocol_quintTupledLambdaParam128_141[1]
    IN
    [voter |-> intake_intakeProtocol_v,
      revision |-> intake_intakeProtocol_r,
      ballot |-> intake_intakeProtocol_b,
      flaw |-> intake_intakeProtocol_Sound]):
      intake_intakeProtocol_quintTupledLambdaParam128_141 \in
        intake_intakeProtocol_SIGNERS
          \X intake_intakeProtocol_REVISIONS
          \X intake_intakeProtocol_BALLOTS
  }
    \union {
      (LET (*
        @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
      *)
      intake_intakeProtocol_f ==
        intake_intakeProtocol_quintTupledLambdaParam163_180[4]
      IN
      LET (*
        @type: (() => Str);
      *)
      intake_intakeProtocol_b ==
        intake_intakeProtocol_quintTupledLambdaParam163_180[3]
      IN
      LET (*
        @type: (() => Int);
      *)
      intake_intakeProtocol_r ==
        intake_intakeProtocol_quintTupledLambdaParam163_180[2]
      IN
      LET (*
        @type: (() => Str);
      *)
      intake_intakeProtocol_v ==
        intake_intakeProtocol_quintTupledLambdaParam163_180[1]
      IN
      [voter |-> intake_intakeProtocol_v,
        revision |-> intake_intakeProtocol_r,
        ballot |-> intake_intakeProtocol_b,
        flaw |-> intake_intakeProtocol_f]):
        intake_intakeProtocol_quintTupledLambdaParam163_180 \in
          intake_intakeProtocol_SIGNERS
            \X intake_intakeProtocol_REVISIONS
            \X intake_intakeProtocol_FLAWED
            \X { (intake_intakeProtocol_Unsigned),
              (intake_intakeProtocol_BadProof) }
    }

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_statusAny ==
  \E intake_intakeProtocol_v \in intake_intakeProtocol_SIGNERS:
    intake_intakeProtocol_status(intake_intakeProtocol_v)

(*
  @type: ((Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
intake_intakeProtocol_receive(intake_intakeProtocol_c_336, intake_intakeProtocol_p_336) ==
  LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  intake_intakeProtocol_verdict ==
    intake_intakeProtocol_precheck((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
    intake_intakeProtocol_p_336)
  IN
  (\A intake_intakeProtocol_j_285 \in intake_intakeProtocol_inflight:
      intake_intakeProtocol_j_285["conn"] /= intake_intakeProtocol_c_336)
    /\ intake_intakeProtocol_inflight'
      := (IF intake_intakeProtocol_verdict = intake_intakeProtocol_Verify
      THEN intake_intakeProtocol_inflight
        \union {[conn |-> intake_intakeProtocol_c_336,
          packet |-> intake_intakeProtocol_p_336]}
      ELSE intake_intakeProtocol_inflight)
    /\ intake_intakeProtocol_reply'
      := intake_intakeProtocol_replyOf((intake_intakeProtocol_verdict))
    /\ intake_intakeProtocol_issued'
      := intake_intakeProtocol_issued
        \union intake_intakeProtocol_receipts((intake_intakeProtocol_replyOf((intake_intakeProtocol_verdict))))
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_ended' := intake_intakeProtocol_ended
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (({ conn: Int, packet: { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str } }) => Bool);
*)
intake_intakeProtocol_commit(intake_intakeProtocol_job_419) ==
  LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  intake_intakeProtocol_verdict ==
    intake_intakeProtocol_transact((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
    intake_intakeProtocol_frozen, intake_intakeProtocol_ended, intake_intakeProtocol_now,
    intake_intakeProtocol_job_419["packet"])
  IN
  LET (*
    @type: (() => Bool);
  *)
  intake_intakeProtocol_late ==
    intake_intakeProtocol_readsClock(intake_intakeProtocol_log, intake_intakeProtocol_job_419[
        "packet"
      ])
      /\ intake_intakeProtocol_now >= intake_intakeProtocol_STOP
  IN
  intake_intakeProtocol_job_419 \in intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_inflight'
      := intake_intakeProtocol_inflight \ {intake_intakeProtocol_job_419}
    /\ intake_intakeProtocol_log'
      := intake_intakeProtocol_rowsAfter(intake_intakeProtocol_log, (intake_intakeProtocol_verdict))
    /\ intake_intakeProtocol_reply'
      := intake_intakeProtocol_replyOf((intake_intakeProtocol_verdict))
    /\ intake_intakeProtocol_issued'
      := intake_intakeProtocol_issued
        \union intake_intakeProtocol_receipts((intake_intakeProtocol_replyOf((intake_intakeProtocol_verdict))))
    /\ intake_intakeProtocol_admittedLate'
      := (intake_intakeProtocol_admittedLate
        \/ (intake_intakeProtocol_deadlineSeen
          /\ intake_intakeProtocol_rowsAfter(intake_intakeProtocol_log, (intake_intakeProtocol_verdict))
            /= intake_intakeProtocol_log))
    /\ intake_intakeProtocol_ended'
      := (intake_intakeProtocol_ended \/ intake_intakeProtocol_late)
    /\ intake_intakeProtocol_deadlineSeen'
      := (intake_intakeProtocol_deadlineSeen \/ intake_intakeProtocol_late)
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now

(*
  @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_board ==
  intake_intakeProtocol_replay(intake_intakeProtocol_log, (intake_intakeProtocol_VOTERS),
  (intake_intakeProtocol_START), (intake_intakeProtocol_STOP))

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_retryReturnsTheReceipt ==
  \A intake_intakeProtocol_i_1065 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var8 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var8 = {}
  THEN {}
  ELSE (__quint_var8 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_precheck((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
      (intake_intakeProtocol_packetOf(intake_intakeProtocol_log[
        (intake_intakeProtocol_i_1065 + 1)
      ])))
        = intake_intakeProtocol_Again(intake_intakeProtocol_log[
          (intake_intakeProtocol_i_1065 + 1)
        ])
      /\ intake_intakeProtocol_transact((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
      intake_intakeProtocol_frozen, intake_intakeProtocol_ended, intake_intakeProtocol_now,
      (intake_intakeProtocol_packetOf(intake_intakeProtocol_log[
        (intake_intakeProtocol_i_1065 + 1)
      ])))
        = intake_intakeProtocol_Again(intake_intakeProtocol_log[
          (intake_intakeProtocol_i_1065 + 1)
        ])

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_usedRevisionRefused ==
  \A intake_intakeProtocol_i_1132 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var9 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var9 = {}
  THEN {}
  ELSE (__quint_var9 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    \A intake_intakeProtocol_p_1130 \in {
      intake_intakeProtocol_p_1103 \in intake_intakeProtocol_PACKETS:
        intake_intakeProtocol_p_1103["voter"]
            = intake_intakeProtocol_log[(intake_intakeProtocol_i_1132 + 1)][
              "voter"
            ]
          /\ intake_intakeProtocol_p_1103["revision"]
            = intake_intakeProtocol_log[(intake_intakeProtocol_i_1132 + 1)][
              "revision"
            ]
          /\ intake_intakeProtocol_p_1103
            /= intake_intakeProtocol_packetOf(intake_intakeProtocol_log[
              (intake_intakeProtocol_i_1132 + 1)
            ])
          /\ intake_intakeProtocol_p_1103["flaw"]
            /= intake_intakeProtocol_Unsigned
    }:
      intake_intakeProtocol_precheck((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
        intake_intakeProtocol_p_1130)
          = intake_intakeProtocol_Refuse("revision-conflict")
        /\ (intake_intakeProtocol_p_1130["flaw"]
            = intake_intakeProtocol_BadProof
          \/ intake_intakeProtocol_transact((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
          intake_intakeProtocol_frozen, intake_intakeProtocol_ended, intake_intakeProtocol_now,
          intake_intakeProtocol_p_1130)
            = intake_intakeProtocol_Refuse("revision-conflict"))

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_receiveAny ==
  \E intake_intakeProtocol_c \in intake_intakeProtocol_CONNECTIONS:
    \E intake_intakeProtocol_p \in intake_intakeProtocol_PACKETS:
      intake_intakeProtocol_receive(intake_intakeProtocol_c, intake_intakeProtocol_p)

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_commitAny ==
  \E intake_intakeProtocol_job \in intake_intakeProtocol_inflight:
    intake_intakeProtocol_commit(intake_intakeProtocol_job)

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_verifierAccepts ==
  (intake_intakeProtocol_board)["error"] = ""
    /\ (intake_intakeProtocol_board)["count"] = Len(intake_intakeProtocol_log)
    /\ (\A intake_intakeProtocol_v_1030 \in intake_intakeProtocol_VOTERS:
      LET (*
        @type: (() => Int);
      *)
      intake_intakeProtocol_m ==
        intake_intakeProtocol_latestRevision(intake_intakeProtocol_log, intake_intakeProtocol_v_1030)
      IN
      IF intake_intakeProtocol_m = 0
      THEN ~(intake_intakeProtocol_v_1030
        \in DOMAIN ((intake_intakeProtocol_board)["effective"]))
      ELSE intake_intakeProtocol_v_1030
          \in DOMAIN ((intake_intakeProtocol_board)["effective"])
        /\ intake_intakeProtocol_stored(intake_intakeProtocol_log, intake_intakeProtocol_v_1030,
        (intake_intakeProtocol_m))
          = <<
            (intake_intakeProtocol_board)["effective"][
              intake_intakeProtocol_v_1030
            ]
          >>)

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_receiptsVerify ==
  \A intake_intakeProtocol_r_1232 \in intake_intakeProtocol_issued:
    intake_intakeProtocol_receiptStatus(intake_intakeProtocol_log, (intake_intakeProtocol_board),
    intake_intakeProtocol_r_1232)
      \in { "counted", "superseded" }

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_step ==
  intake_intakeProtocol_receiveAny
    \/ intake_intakeProtocol_commitAny
    \/ intake_intakeProtocol_statusAny
    \/ intake_intakeProtocol_tick
    \/ intake_intakeProtocol_freeze
    \/ intake_intakeProtocol_freezeInterrupted
    \/ intake_intakeProtocol_restart

(*
  @type: (() => Bool);
*)
q_inv ==
  ((((((((((((intake_intakeProtocol_slotsContiguous
                            /\ intake_intakeProtocol_revisionsInOrder)
                          /\ intake_intakeProtocol_onlyTheRoll)
                        /\ intake_intakeProtocol_verifierAccepts)
                      /\ intake_intakeProtocol_retryReturnsTheReceipt)
                    /\ intake_intakeProtocol_usedRevisionRefused)
                  /\ intake_intakeProtocol_insideTheWindow)
                /\ intake_intakeProtocol_frozenBoardFixed)
              /\ intake_intakeProtocol_receiptOnlyForAdmittedSlot)
            /\ intake_intakeProtocol_everyRowHasItsReceipt)
          /\ intake_intakeProtocol_receiptsVerify)
        /\ intake_intakeProtocol_statusIsAdmitted)
      /\ intake_intakeProtocol_nothingAfterTheDeadline)

(*
  @type: (() => Bool);
*)
q_step == intake_intakeProtocol_step

================================================================================
