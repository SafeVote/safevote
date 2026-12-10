-------------------------------- MODULE intake --------------------------------

EXTENDS Integers, Sequences, FiniteSets, TLC, Apalache, Variants

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: ((Int, Int, Str, Int, Str) => { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
*)
row(s_1395, t_1395, v_1395, r_1395, b_1395) ==
  [slot |-> s_1395,
    time |-> t_1395,
    voter |-> v_1395,
    revision |-> r_1395,
    ballot |-> b_1395]

(*
  @type: ((Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => { conn: Int, packet: { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str } });
*)
job(c_1407, p_1407) == [conn |-> c_1407, packet |-> p_1407]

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
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
intake_intakeProtocol_Unsigned == Variant("Unsigned", [tag |-> "UNIT"])

(*
  @type: ((Str) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_Refuse(intake_intakeProtocol___RefuseParam_2806) ==
  Variant("Refuse", intake_intakeProtocol___RefuseParam_2806)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str, Int) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
intake_intakeProtocol_stored(intake_intakeProtocol_rows_2832, intake_intakeProtocol_voter_2832,
intake_intakeProtocol_revision_2832) ==
  (LET (*
    @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  __QUINT_LAMBDA2(__quint_var0, __QUINT_LAMBDA1) ==
    IF LET (*
      @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
    *)
    __QUINT_LAMBDA0(intake_intakeProtocol_c_2830) ==
      intake_intakeProtocol_c_2830["voter"] = intake_intakeProtocol_voter_2832
        /\ intake_intakeProtocol_c_2830["revision"]
          = intake_intakeProtocol_revision_2832
    IN
    __QUINT_LAMBDA0(__QUINT_LAMBDA1)
    THEN Append(__quint_var0, __QUINT_LAMBDA1)
    ELSE __quint_var0
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA2, <<>>, intake_intakeProtocol_rows_2832))

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
intake_intakeProtocol_Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_Again(intake_intakeProtocol___AgainParam_2800) ==
  Variant("Again", intake_intakeProtocol___AgainParam_2800)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str) => Int);
*)
intake_intakeProtocol_latestRevision(intake_intakeProtocol_rows_2862, intake_intakeProtocol_voter_2862) ==
  (LET (*
    @type: ((Int, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Int);
  *)
  __QUINT_LAMBDA3(intake_intakeProtocol_m_2860, intake_intakeProtocol_c_2860) ==
    IF intake_intakeProtocol_c_2860["voter"] = intake_intakeProtocol_voter_2862
      /\ intake_intakeProtocol_c_2860["revision"] > intake_intakeProtocol_m_2860
    THEN intake_intakeProtocol_c_2860["revision"]
    ELSE intake_intakeProtocol_m_2860
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA3, 0, intake_intakeProtocol_rows_2862))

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
intake_intakeProtocol_Admit(intake_intakeProtocol___AdmitParam_2794) ==
  Variant("Admit", intake_intakeProtocol___AdmitParam_2794)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str })) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
intake_intakeProtocol_rowsAfter(intake_intakeProtocol_rows_3183, intake_intakeProtocol_v_3183) ==
  CASE VariantTag(intake_intakeProtocol_v_3183) = "Admit"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA10(intake_intakeProtocol_c_3178) ==
        Append(intake_intakeProtocol_rows_3183, intake_intakeProtocol_c_3178)
      IN
      __QUINT_LAMBDA10((VariantGetUnsafe("Admit", intake_intakeProtocol_v_3183)))
    [] OTHER
      -> (LET (*
        @type: ((c) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA11(intake_intakeProtocol___3181) ==
        intake_intakeProtocol_rows_3183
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
sameTracker(a_2664, b_2664) ==
  (a_2664["voter"] = b_2664["voter"] /\ a_2664["revision"] = b_2664["revision"])
    /\ a_2664["ballot"] = b_2664["ballot"]

(*
  @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_emptyBoard ==
  [error |-> "", count |-> 0, lastTime |-> 0, effective |-> SetAsFun({})]

(*
  @type: (((Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str) => Int);
*)
intake_intakeProtocol_nextRevision(intake_intakeProtocol_effective_2501, intake_intakeProtocol_voter_2501) ==
  IF intake_intakeProtocol_voter_2501
    \in DOMAIN intake_intakeProtocol_effective_2501
  THEN intake_intakeProtocol_effective_2501[intake_intakeProtocol_voter_2501][
    "revision"
  ]
    + 1
  ELSE 1

(*
  @type: ((d) => None({ tag: Str }) | Some(d));
*)
intake_intakeProtocol_Some(intake_intakeProtocol___SomeParam_2449) ==
  Variant("Some", intake_intakeProtocol___SomeParam_2449)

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
intake_intakeProtocol_sameTracker(intake_intakeProtocol_a_2664, intake_intakeProtocol_b_2664) ==
  (intake_intakeProtocol_a_2664["voter"] = intake_intakeProtocol_b_2664["voter"]
      /\ intake_intakeProtocol_a_2664["revision"]
        = intake_intakeProtocol_b_2664["revision"])
    /\ intake_intakeProtocol_a_2664["ballot"]
      = intake_intakeProtocol_b_2664["ballot"]

(*
  @type: ((Str, Int, Str) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
sound(v_1371, r_1371, b_1371) ==
  [voter |-> v_1371, revision |-> r_1371, ballot |-> b_1371, flaw |-> Sound]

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
intake_intakeProtocol_retried(intake_intakeProtocol_old_2907, intake_intakeProtocol_p_2907) ==
  IF intake_intakeProtocol_p_2907["flaw"] = intake_intakeProtocol_Sound
    /\ intake_intakeProtocol_old_2907["ballot"]
      = intake_intakeProtocol_p_2907["ballot"]
  THEN intake_intakeProtocol_Again(intake_intakeProtocol_old_2907)
  ELSE intake_intakeProtocol_Refuse("revision-conflict")

(*
  @type: (() => { roll: Set(Str), start: Int, stop: Int });
*)
intake_intakeProtocol_RULES ==
  [roll |-> intake_intakeProtocol_VOTERS,
    start |-> intake_intakeProtocol_START,
    stop |-> intake_intakeProtocol_STOP]

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
intake_intakeProtocol_fresh(intake_intakeProtocol_rows_2926, intake_intakeProtocol_p_2926) ==
  Len((intake_intakeProtocol_stored(intake_intakeProtocol_rows_2926, intake_intakeProtocol_p_2926[
    "voter"
  ], intake_intakeProtocol_p_2926["revision"])))
    = 0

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
  @type: ((Str) => Bool);
*)
intake_intakeProtocol_status(intake_intakeProtocol_v_496) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  intake_intakeProtocol_newest ==
    intake_intakeProtocol_stored(intake_intakeProtocol_log, intake_intakeProtocol_v_496,
    (intake_intakeProtocol_latestRevision(intake_intakeProtocol_log, intake_intakeProtocol_v_496)))
  IN
  intake_intakeProtocol_reply'
      := (IF ~(intake_intakeProtocol_v_496 \in intake_intakeProtocol_VOTERS)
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
receiptStatus(rows_2717, b_2717, t_2717) ==
  IF t_2717["slot"] >= b_2717["count"]
  THEN "outside-close"
  ELSE IF ~(rows_2717[(t_2717["slot"] + 1)]["time"] = t_2717["time"]
    /\ sameTracker(rows_2717[(t_2717["slot"] + 1)], t_2717))
  THEN "slot-conflict"
  ELSE IF sameTracker(b_2717["effective"][t_2717["voter"]], t_2717)
  THEN "counted"
  ELSE "superseded"

(*
  @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_admit(intake_intakeProtocol_b_2609, intake_intakeProtocol_c_2609,
intake_intakeProtocol_roll_2609, intake_intakeProtocol_start_2609, intake_intakeProtocol_stop_2609) ==
  IF intake_intakeProtocol_b_2609["error"] /= ""
  THEN intake_intakeProtocol_b_2609
  ELSE IF ~(intake_intakeProtocol_start_2609
      <= intake_intakeProtocol_c_2609["time"]
    /\ intake_intakeProtocol_c_2609["time"] < intake_intakeProtocol_stop_2609)
  THEN [ intake_intakeProtocol_b_2609 EXCEPT !["error"] = "invalid-receipt" ]
  ELSE IF ~(intake_intakeProtocol_c_2609["slot"]
      = intake_intakeProtocol_b_2609["count"]
    /\ intake_intakeProtocol_b_2609["lastTime"]
      <= intake_intakeProtocol_c_2609["time"])
  THEN [ intake_intakeProtocol_b_2609 EXCEPT !["error"] = "invalid-order" ]
  ELSE IF ~(intake_intakeProtocol_c_2609["voter"]
    \in intake_intakeProtocol_roll_2609)
  THEN [ intake_intakeProtocol_b_2609 EXCEPT !["error"] = "invalid-admission" ]
  ELSE IF intake_intakeProtocol_c_2609["revision"]
    /= intake_intakeProtocol_nextRevision(intake_intakeProtocol_b_2609[
      "effective"
    ], intake_intakeProtocol_c_2609["voter"])
  THEN [ intake_intakeProtocol_b_2609 EXCEPT !["error"] = "revision-conflict" ]
  ELSE [error |-> "",
    count |-> intake_intakeProtocol_b_2609["count"] + 1,
    lastTime |-> intake_intakeProtocol_c_2609["time"],
    effective |->
      LET (*
        @type: (() => (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __quint_var1 == intake_intakeProtocol_b_2609["effective"]
      IN
      LET (*@type: (() => Set(Str)); *) __quint_var2 == DOMAIN __quint_var1 IN
      [
        __quint_var3 \in
          {intake_intakeProtocol_c_2609["voter"]} \union __quint_var2 |->
          IF __quint_var3 = intake_intakeProtocol_c_2609["voter"]
          THEN intake_intakeProtocol_c_2609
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
intake_intakeProtocol_storageRollback(intake_intakeProtocol_keep_754) ==
  intake_intakeProtocol_keep_754 < Len(intake_intakeProtocol_log)
    /\ intake_intakeProtocol_log'
      := SubSeq(intake_intakeProtocol_log, (0 + 1), intake_intakeProtocol_keep_754)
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
  \A intake_intakeProtocol_r_1231 \in intake_intakeProtocol_issued:
    intake_intakeProtocol_r_1231["slot"] < Len(intake_intakeProtocol_log)
      /\ intake_intakeProtocol_log[(intake_intakeProtocol_r_1231["slot"] + 1)]
        = intake_intakeProtocol_r_1231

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
  \A intake_intakeProtocol_i_954 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var4 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var4 = {}
  THEN {}
  ELSE (__quint_var4 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_log[(intake_intakeProtocol_i_954 + 1)]["slot"]
      = intake_intakeProtocol_i_954

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_revisionsInOrder ==
  \A intake_intakeProtocol_v_984 \in intake_intakeProtocol_VOTERS:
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
        __QUINT_LAMBDA13(intake_intakeProtocol_c_966) ==
          intake_intakeProtocol_c_966["voter"] = intake_intakeProtocol_v_984
        IN
        __QUINT_LAMBDA13(__QUINT_LAMBDA14)
        THEN Append(__quint_var5, __QUINT_LAMBDA14)
        ELSE __quint_var5
      IN
      ApaFoldSeqLeft(__QUINT_LAMBDA15, <<>>, intake_intakeProtocol_log))
    IN
    \A intake_intakeProtocol_i_981 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var6 == DOMAIN intake_intakeProtocol_mine
    IN
    IF __quint_var6 = {}
    THEN {}
    ELSE (__quint_var6 \union {0}) \ {(Len((intake_intakeProtocol_mine)))}:
      (intake_intakeProtocol_mine)[(intake_intakeProtocol_i_981 + 1)][
        "revision"
      ]
        = intake_intakeProtocol_i_981 + 1

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_onlyTheRoll ==
  \A intake_intakeProtocol_i_997 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var7 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var7 = {}
  THEN {}
  ELSE (__quint_var7 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_log[(intake_intakeProtocol_i_997 + 1)]["voter"]
      \in intake_intakeProtocol_VOTERS

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
intake_intakeProtocol_packetOf(intake_intakeProtocol_c_2882) ==
  [voter |-> intake_intakeProtocol_c_2882["voter"],
    revision |-> intake_intakeProtocol_c_2882["revision"],
    ballot |-> intake_intakeProtocol_c_2882["ballot"],
    flaw |-> intake_intakeProtocol_Sound]

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_insideTheWindow ==
  \A intake_intakeProtocol_i_1193 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var10 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var10 = {}
  THEN {}
  ELSE (__quint_var10 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_START
        <= intake_intakeProtocol_log[(intake_intakeProtocol_i_1193 + 1)]["time"]
      /\ intake_intakeProtocol_log[(intake_intakeProtocol_i_1193 + 1)]["time"]
        < intake_intakeProtocol_STOP
      /\ (intake_intakeProtocol_i_1193 = 0
        \/ intake_intakeProtocol_log[(intake_intakeProtocol_i_1193 - 1 + 1)][
          "time"
        ]
          <= intake_intakeProtocol_log[(intake_intakeProtocol_i_1193 + 1)][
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
  \A intake_intakeProtocol_i_1242 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var11 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var11 = {}
  THEN {}
  ELSE (__quint_var11 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_log[(intake_intakeProtocol_i_1242 + 1)]
      \in intake_intakeProtocol_issued

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Str);
*)
intake_intakeProtocol_receiptStatus(intake_intakeProtocol_rows_2717, intake_intakeProtocol_b_2717,
intake_intakeProtocol_t_2717) ==
  IF intake_intakeProtocol_t_2717["slot"]
    >= intake_intakeProtocol_b_2717["count"]
  THEN "outside-close"
  ELSE IF ~(intake_intakeProtocol_rows_2717[
      (intake_intakeProtocol_t_2717["slot"] + 1)
    ][
      "time"
    ]
      = intake_intakeProtocol_t_2717["time"]
    /\ intake_intakeProtocol_sameTracker(intake_intakeProtocol_rows_2717[
      (intake_intakeProtocol_t_2717["slot"] + 1)
    ], intake_intakeProtocol_t_2717))
  THEN "slot-conflict"
  ELSE IF intake_intakeProtocol_sameTracker(intake_intakeProtocol_b_2717[
    "effective"
  ][
    intake_intakeProtocol_t_2717["voter"]
  ], intake_intakeProtocol_t_2717)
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
      __QUINT_LAMBDA16(intake_intakeProtocol_c_1286) ==
        (intake_intakeProtocol_c_1286["slot"] < Len(intake_intakeProtocol_log)
            /\ intake_intakeProtocol_log[
              (intake_intakeProtocol_c_1286["slot"] + 1)
            ]
              = intake_intakeProtocol_c_1286)
          /\ intake_intakeProtocol_c_1286["revision"]
            = intake_intakeProtocol_latestRevision(intake_intakeProtocol_log, intake_intakeProtocol_c_1286[
              "voter"
            ])
      IN
      __QUINT_LAMBDA16((VariantGetUnsafe("Latest", intake_intakeProtocol_reply)))
    [] OTHER
      -> (LET (*
        @type: ((g) => Bool);
      *)
      __QUINT_LAMBDA17(intake_intakeProtocol___1289) == TRUE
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
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_inspect(intake_intakeProtocol_rules_3063, intake_intakeProtocol_rows_3063,
intake_intakeProtocol_isFrozen_3063, intake_intakeProtocol_isEnded_3063, intake_intakeProtocol_time_3063,
intake_intakeProtocol_p_3063) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  intake_intakeProtocol_old ==
    intake_intakeProtocol_stored(intake_intakeProtocol_rows_3063, intake_intakeProtocol_p_3063[
      "voter"
    ], intake_intakeProtocol_p_3063["revision"])
  IN
  LET (*
    @type: (() => Int);
  *)
  intake_intakeProtocol_n == Len(intake_intakeProtocol_rows_3063)
  IN
  IF Len((intake_intakeProtocol_old)) > 0
  THEN intake_intakeProtocol_retried((intake_intakeProtocol_old)[(0 + 1)], intake_intakeProtocol_p_3063)
  ELSE IF ((intake_intakeProtocol_isFrozen_3063
        \/ intake_intakeProtocol_isEnded_3063)
      \/ intake_intakeProtocol_time_3063
        < intake_intakeProtocol_rules_3063["start"])
    \/ intake_intakeProtocol_time_3063
      >= intake_intakeProtocol_rules_3063["stop"]
  THEN intake_intakeProtocol_Refuse("outside-window")
  ELSE IF intake_intakeProtocol_n >= 4294967295
    \/ (intake_intakeProtocol_n > 0
      /\ intake_intakeProtocol_time_3063
        < intake_intakeProtocol_rows_3063[(intake_intakeProtocol_n - 1 + 1)][
          "time"
        ])
  THEN intake_intakeProtocol_Refuse("invalid-clock-or-size")
  ELSE IF intake_intakeProtocol_p_3063["revision"]
    /= intake_intakeProtocol_latestRevision(intake_intakeProtocol_rows_3063, intake_intakeProtocol_p_3063[
      "voter"
    ])
      + 1
  THEN intake_intakeProtocol_Refuse("revision-conflict")
  ELSE intake_intakeProtocol_Verify

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
intake_intakeProtocol_precheckReadsClock(intake_intakeProtocol_rules_2953, intake_intakeProtocol_rows_2953,
intake_intakeProtocol_p_2953) ==
  (intake_intakeProtocol_p_2953["flaw"] /= intake_intakeProtocol_Unsigned
      /\ intake_intakeProtocol_p_2953["voter"]
        \in intake_intakeProtocol_rules_2953["roll"])
    /\ intake_intakeProtocol_fresh(intake_intakeProtocol_rows_2953, intake_intakeProtocol_p_2953)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
intake_intakeProtocol_readsClock(intake_intakeProtocol_rows_2970, intake_intakeProtocol_p_2970) ==
  intake_intakeProtocol_p_2970["flaw"] = intake_intakeProtocol_Sound
    /\ intake_intakeProtocol_fresh(intake_intakeProtocol_rows_2970, intake_intakeProtocol_p_2970)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_replay(intake_intakeProtocol_rows_2634, intake_intakeProtocol_roll_2634,
intake_intakeProtocol_start_2634, intake_intakeProtocol_stop_2634) ==
  (LET (*
    @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
  *)
  __QUINT_LAMBDA12(intake_intakeProtocol_b_2632, intake_intakeProtocol_c_2632) ==
    intake_intakeProtocol_admit(intake_intakeProtocol_b_2632, intake_intakeProtocol_c_2632,
    intake_intakeProtocol_roll_2634, intake_intakeProtocol_start_2634, intake_intakeProtocol_stop_2634)
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA12, (intake_intakeProtocol_emptyBoard), intake_intakeProtocol_rows_2634))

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
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_precheck(intake_intakeProtocol_rules_3105, intake_intakeProtocol_rows_3105,
intake_intakeProtocol_isFrozen_3105, intake_intakeProtocol_isEnded_3105, intake_intakeProtocol_time_3105,
intake_intakeProtocol_p_3105) ==
  IF intake_intakeProtocol_p_3105["flaw"] = intake_intakeProtocol_Unsigned
  THEN intake_intakeProtocol_Refuse("invalid-voter-signature")
  ELSE IF ~(intake_intakeProtocol_p_3105["voter"]
    \in intake_intakeProtocol_rules_3105["roll"])
  THEN intake_intakeProtocol_Refuse("unknown-key")
  ELSE intake_intakeProtocol_inspect(intake_intakeProtocol_rules_3105, intake_intakeProtocol_rows_3105,
  intake_intakeProtocol_isFrozen_3105, intake_intakeProtocol_isEnded_3105, intake_intakeProtocol_time_3105,
  intake_intakeProtocol_p_3105)

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_transact(intake_intakeProtocol_rules_3162, intake_intakeProtocol_rows_3162,
intake_intakeProtocol_isFrozen_3162, intake_intakeProtocol_isEnded_3162, intake_intakeProtocol_time_3162,
intake_intakeProtocol_p_3162) ==
  IF intake_intakeProtocol_p_3162["flaw"] = intake_intakeProtocol_BadProof
  THEN intake_intakeProtocol_Refuse("invalid-contest-proof")
  ELSE LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  intake_intakeProtocol_checked ==
    intake_intakeProtocol_inspect(intake_intakeProtocol_rules_3162, intake_intakeProtocol_rows_3162,
    intake_intakeProtocol_isFrozen_3162, intake_intakeProtocol_isEnded_3162, intake_intakeProtocol_time_3162,
    intake_intakeProtocol_p_3162)
  IN
  IF intake_intakeProtocol_checked /= intake_intakeProtocol_Verify
  THEN intake_intakeProtocol_checked
  ELSE intake_intakeProtocol_Admit([slot |->
      Len(intake_intakeProtocol_rows_3162),
    time |-> intake_intakeProtocol_time_3162,
    voter |-> intake_intakeProtocol_p_3162["voter"],
    revision |-> intake_intakeProtocol_p_3162["revision"],
    ballot |-> intake_intakeProtocol_p_3162["ballot"]])

(*
  @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_board ==
  intake_intakeProtocol_replay(intake_intakeProtocol_log, (intake_intakeProtocol_VOTERS),
  (intake_intakeProtocol_START), (intake_intakeProtocol_STOP))

(*
  @type: ((Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
intake_intakeProtocol_receive(intake_intakeProtocol_c_353, intake_intakeProtocol_p_353) ==
  LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  intake_intakeProtocol_verdict ==
    intake_intakeProtocol_precheck((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
    intake_intakeProtocol_frozen, intake_intakeProtocol_ended, intake_intakeProtocol_now,
    intake_intakeProtocol_p_353)
  IN
  LET (*
    @type: (() => Bool);
  *)
  intake_intakeProtocol_late ==
    intake_intakeProtocol_precheckReadsClock((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
      intake_intakeProtocol_p_353)
      /\ intake_intakeProtocol_now >= intake_intakeProtocol_STOP
  IN
  (\A intake_intakeProtocol_j_297 \in intake_intakeProtocol_inflight:
      intake_intakeProtocol_j_297["conn"] /= intake_intakeProtocol_c_353)
    /\ intake_intakeProtocol_inflight'
      := (IF intake_intakeProtocol_verdict = intake_intakeProtocol_Verify
      THEN intake_intakeProtocol_inflight
        \union {[conn |-> intake_intakeProtocol_c_353,
          packet |-> intake_intakeProtocol_p_353]}
      ELSE intake_intakeProtocol_inflight)
    /\ intake_intakeProtocol_reply'
      := intake_intakeProtocol_replyOf((intake_intakeProtocol_verdict))
    /\ intake_intakeProtocol_issued'
      := intake_intakeProtocol_issued
        \union intake_intakeProtocol_receipts((intake_intakeProtocol_replyOf((intake_intakeProtocol_verdict))))
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_ended'
      := (intake_intakeProtocol_ended \/ intake_intakeProtocol_late)
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_deadlineSeen'
      := (intake_intakeProtocol_deadlineSeen \/ intake_intakeProtocol_late)
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (({ conn: Int, packet: { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str } }) => Bool);
*)
intake_intakeProtocol_commit(intake_intakeProtocol_job_436) ==
  LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  intake_intakeProtocol_verdict ==
    intake_intakeProtocol_transact((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
    intake_intakeProtocol_frozen, intake_intakeProtocol_ended, intake_intakeProtocol_now,
    intake_intakeProtocol_job_436["packet"])
  IN
  LET (*
    @type: (() => Bool);
  *)
  intake_intakeProtocol_late ==
    intake_intakeProtocol_readsClock(intake_intakeProtocol_log, intake_intakeProtocol_job_436[
        "packet"
      ])
      /\ intake_intakeProtocol_now >= intake_intakeProtocol_STOP
  IN
  intake_intakeProtocol_job_436 \in intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_inflight'
      := intake_intakeProtocol_inflight \ {intake_intakeProtocol_job_436}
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
  @type: (() => Bool);
*)
intake_intakeProtocol_verifierAccepts ==
  (intake_intakeProtocol_board)["error"] = ""
    /\ (intake_intakeProtocol_board)["count"] = Len(intake_intakeProtocol_log)
    /\ (\A intake_intakeProtocol_v_1047 \in intake_intakeProtocol_VOTERS:
      LET (*
        @type: (() => Int);
      *)
      intake_intakeProtocol_m ==
        intake_intakeProtocol_latestRevision(intake_intakeProtocol_log, intake_intakeProtocol_v_1047)
      IN
      IF intake_intakeProtocol_m = 0
      THEN ~(intake_intakeProtocol_v_1047
        \in DOMAIN ((intake_intakeProtocol_board)["effective"]))
      ELSE intake_intakeProtocol_v_1047
          \in DOMAIN ((intake_intakeProtocol_board)["effective"])
        /\ intake_intakeProtocol_stored(intake_intakeProtocol_log, intake_intakeProtocol_v_1047,
        (intake_intakeProtocol_m))
          = <<
            (intake_intakeProtocol_board)["effective"][
              intake_intakeProtocol_v_1047
            ]
          >>)

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_retryReturnsTheReceipt ==
  \A intake_intakeProtocol_i_1085 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var8 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var8 = {}
  THEN {}
  ELSE (__quint_var8 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_precheck((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
      intake_intakeProtocol_frozen, intake_intakeProtocol_ended, intake_intakeProtocol_now,
      (intake_intakeProtocol_packetOf(intake_intakeProtocol_log[
        (intake_intakeProtocol_i_1085 + 1)
      ])))
        = intake_intakeProtocol_Again(intake_intakeProtocol_log[
          (intake_intakeProtocol_i_1085 + 1)
        ])
      /\ intake_intakeProtocol_transact((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
      intake_intakeProtocol_frozen, intake_intakeProtocol_ended, intake_intakeProtocol_now,
      (intake_intakeProtocol_packetOf(intake_intakeProtocol_log[
        (intake_intakeProtocol_i_1085 + 1)
      ])))
        = intake_intakeProtocol_Again(intake_intakeProtocol_log[
          (intake_intakeProtocol_i_1085 + 1)
        ])

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_usedRevisionRefused ==
  \A intake_intakeProtocol_i_1155 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var9 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var9 = {}
  THEN {}
  ELSE (__quint_var9 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    \A intake_intakeProtocol_p_1153 \in {
      intake_intakeProtocol_p_1123 \in intake_intakeProtocol_PACKETS:
        intake_intakeProtocol_p_1123["voter"]
            = intake_intakeProtocol_log[(intake_intakeProtocol_i_1155 + 1)][
              "voter"
            ]
          /\ intake_intakeProtocol_p_1123["revision"]
            = intake_intakeProtocol_log[(intake_intakeProtocol_i_1155 + 1)][
              "revision"
            ]
          /\ intake_intakeProtocol_p_1123
            /= intake_intakeProtocol_packetOf(intake_intakeProtocol_log[
              (intake_intakeProtocol_i_1155 + 1)
            ])
          /\ intake_intakeProtocol_p_1123["flaw"]
            /= intake_intakeProtocol_Unsigned
    }:
      intake_intakeProtocol_precheck((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
        intake_intakeProtocol_frozen, intake_intakeProtocol_ended, intake_intakeProtocol_now,
        intake_intakeProtocol_p_1153)
          = intake_intakeProtocol_Refuse("revision-conflict")
        /\ (intake_intakeProtocol_p_1153["flaw"]
            = intake_intakeProtocol_BadProof
          \/ intake_intakeProtocol_transact((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
          intake_intakeProtocol_frozen, intake_intakeProtocol_ended, intake_intakeProtocol_now,
          intake_intakeProtocol_p_1153)
            = intake_intakeProtocol_Refuse("revision-conflict"))

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_receiptsVerify ==
  \A intake_intakeProtocol_r_1255 \in intake_intakeProtocol_issued:
    intake_intakeProtocol_receiptStatus(intake_intakeProtocol_log, (intake_intakeProtocol_board),
    intake_intakeProtocol_r_1255)
      \in { "counted", "superseded" }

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
q_step == intake_intakeProtocol_step

================================================================================
