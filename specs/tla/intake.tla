-------------------------------- MODULE intake --------------------------------

EXTENDS Integers, Sequences, FiniteSets, TLC, Apalache, Variants

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: ((Int, Int, Str, Int, Str) => { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
*)
row(s_1319, t_1319, v_1319, r_1319, b_1319) ==
  [slot |-> s_1319,
    time |-> t_1319,
    voter |-> v_1319,
    revision |-> r_1319,
    ballot |-> b_1319]

(*
  @type: ((Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => { conn: Int, packet: { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str } });
*)
job(c_1331, p_1331) == [conn |-> c_1331, packet |-> p_1331]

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
  @type: (() => Int);
*)
intake_intakeProtocol_STOP == 3

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str, Int) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
intake_intakeProtocol_stored(intake_intakeProtocol_rows_2512, intake_intakeProtocol_voter_2512,
intake_intakeProtocol_revision_2512) ==
  (LET (*
    @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  __QUINT_LAMBDA2(__quint_var0, __QUINT_LAMBDA1) ==
    IF LET (*
      @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
    *)
    __QUINT_LAMBDA0(intake_intakeProtocol_c_2510) ==
      intake_intakeProtocol_c_2510["voter"] = intake_intakeProtocol_voter_2512
        /\ intake_intakeProtocol_c_2510["revision"]
          = intake_intakeProtocol_revision_2512
    IN
    __QUINT_LAMBDA0(__QUINT_LAMBDA1)
    THEN Append(__quint_var0, __QUINT_LAMBDA1)
    ELSE __quint_var0
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA2, <<>>, intake_intakeProtocol_rows_2512))

(*
  @type: ((Str) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_Refuse(intake_intakeProtocol___RefuseParam_2486) ==
  Variant("Refuse", intake_intakeProtocol___RefuseParam_2486)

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
intake_intakeProtocol_Again(intake_intakeProtocol___AgainParam_2480) ==
  Variant("Again", intake_intakeProtocol___AgainParam_2480)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str) => Int);
*)
intake_intakeProtocol_latestRevision(intake_intakeProtocol_rows_2542, intake_intakeProtocol_voter_2542) ==
  (LET (*
    @type: ((Int, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Int);
  *)
  __QUINT_LAMBDA3(intake_intakeProtocol_m_2540, intake_intakeProtocol_c_2540) ==
    IF intake_intakeProtocol_c_2540["voter"] = intake_intakeProtocol_voter_2542
      /\ intake_intakeProtocol_c_2540["revision"] > intake_intakeProtocol_m_2540
    THEN intake_intakeProtocol_c_2540["revision"]
    ELSE intake_intakeProtocol_m_2540
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA3, 0, intake_intakeProtocol_rows_2542))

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
intake_intakeProtocol_receipts(intake_intakeProtocol_o_232) ==
  CASE VariantTag(intake_intakeProtocol_o_232) = "Receipt"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Set({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA8(intake_intakeProtocol_c_227) ==
        {intake_intakeProtocol_c_227}
      IN
      __QUINT_LAMBDA8((VariantGetUnsafe("Receipt", intake_intakeProtocol_o_232)))
    [] OTHER
      -> (LET (*
        @type: ((b) => Set({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA9(intake_intakeProtocol___230) == {}
      IN
      __QUINT_LAMBDA9({}))

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
intake_intakeProtocol_BadProof == Variant("BadProof", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_Admit(intake_intakeProtocol___AdmitParam_2474) ==
  Variant("Admit", intake_intakeProtocol___AdmitParam_2474)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str })) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
intake_intakeProtocol_rowsAfter(intake_intakeProtocol_rows_2782, intake_intakeProtocol_v_2782) ==
  CASE VariantTag(intake_intakeProtocol_v_2782) = "Admit"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA10(intake_intakeProtocol_c_2777) ==
        Append(intake_intakeProtocol_rows_2782, intake_intakeProtocol_c_2777)
      IN
      __QUINT_LAMBDA10((VariantGetUnsafe("Admit", intake_intakeProtocol_v_2782)))
    [] OTHER
      -> (LET (*
        @type: ((c) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA11(intake_intakeProtocol___2780) ==
        intake_intakeProtocol_rows_2782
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
sameTracker(a_2344, b_2344) ==
  (a_2344["voter"] = b_2344["voter"] /\ a_2344["revision"] = b_2344["revision"])
    /\ a_2344["ballot"] = b_2344["ballot"]

(*
  @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_emptyBoard ==
  [error |-> "", count |-> 0, lastTime |-> 0, effective |-> SetAsFun({})]

(*
  @type: (((Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str) => Int);
*)
intake_intakeProtocol_nextRevision(intake_intakeProtocol_effective_2181, intake_intakeProtocol_voter_2181) ==
  IF intake_intakeProtocol_voter_2181
    \in DOMAIN intake_intakeProtocol_effective_2181
  THEN intake_intakeProtocol_effective_2181[intake_intakeProtocol_voter_2181][
    "revision"
  ]
    + 1
  ELSE 1

(*
  @type: ((d) => None({ tag: Str }) | Some(d));
*)
intake_intakeProtocol_Some(intake_intakeProtocol___SomeParam_2129) ==
  Variant("Some", intake_intakeProtocol___SomeParam_2129)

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
intake_intakeProtocol_sameTracker(intake_intakeProtocol_a_2344, intake_intakeProtocol_b_2344) ==
  (intake_intakeProtocol_a_2344["voter"] = intake_intakeProtocol_b_2344["voter"]
      /\ intake_intakeProtocol_a_2344["revision"]
        = intake_intakeProtocol_b_2344["revision"])
    /\ intake_intakeProtocol_a_2344["ballot"]
      = intake_intakeProtocol_b_2344["ballot"]

(*
  @type: ((Str, Int, Str) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
sound(v_1295, r_1295, b_1295) ==
  [voter |-> v_1295, revision |-> r_1295, ballot |-> b_1295, flaw |-> Sound]

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_init ==
  intake_intakeProtocol_log = <<>>
    /\ intake_intakeProtocol_frozen = FALSE
    /\ intake_intakeProtocol_terminal = intake_intakeProtocol_None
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
    /\ intake_intakeProtocol_deadlineSeen'
      := (intake_intakeProtocol_deadlineSeen
        \/ intake_intakeProtocol_now + 1 >= intake_intakeProtocol_STOP)
    /\ intake_intakeProtocol_reply' := intake_intakeProtocol_Quiet
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_inflight' := intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_retried(intake_intakeProtocol_old_2587, intake_intakeProtocol_p_2587) ==
  IF intake_intakeProtocol_p_2587["flaw"] = intake_intakeProtocol_Sound
    /\ intake_intakeProtocol_old_2587["ballot"]
      = intake_intakeProtocol_p_2587["ballot"]
  THEN intake_intakeProtocol_Again(intake_intakeProtocol_old_2587)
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
intake_intakeProtocol_replyOf(intake_intakeProtocol_v_215) ==
  CASE VariantTag(intake_intakeProtocol_v_215) = "Verify"
      -> LET (*
        @type: (({ tag: Str }) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA4(intake_intakeProtocol___204) ==
        intake_intakeProtocol_Verifying
      IN
      __QUINT_LAMBDA4((VariantGetUnsafe("Verify", intake_intakeProtocol_v_215)))
    [] VariantTag(intake_intakeProtocol_v_215) = "Admit"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA5(intake_intakeProtocol_c_207) ==
        intake_intakeProtocol_Receipt(intake_intakeProtocol_c_207)
      IN
      __QUINT_LAMBDA5((VariantGetUnsafe("Admit", intake_intakeProtocol_v_215)))
    [] VariantTag(intake_intakeProtocol_v_215) = "Again"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA6(intake_intakeProtocol_c_210) ==
        intake_intakeProtocol_Receipt(intake_intakeProtocol_c_210)
      IN
      __QUINT_LAMBDA6((VariantGetUnsafe("Again", intake_intakeProtocol_v_215)))
    [] VariantTag(intake_intakeProtocol_v_215) = "Refuse"
      -> LET (*
        @type: ((Str) => Exported(Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str })) | Latest({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | NoReturn({ tag: Str }) | Quiet({ tag: Str }) | Receipt({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA7(intake_intakeProtocol_code_213) ==
        intake_intakeProtocol_Refused(intake_intakeProtocol_code_213)
      IN
      __QUINT_LAMBDA7((VariantGetUnsafe("Refuse", intake_intakeProtocol_v_215)))

(*
  @type: ((Str) => Bool);
*)
intake_intakeProtocol_status(intake_intakeProtocol_v_449) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  intake_intakeProtocol_newest ==
    intake_intakeProtocol_stored(intake_intakeProtocol_log, intake_intakeProtocol_v_449,
    (intake_intakeProtocol_latestRevision(intake_intakeProtocol_log, intake_intakeProtocol_v_449)))
  IN
  intake_intakeProtocol_reply'
      := (IF ~(intake_intakeProtocol_v_449 \in intake_intakeProtocol_VOTERS)
      THEN intake_intakeProtocol_Refused("unknown-key")
      ELSE IF Len((intake_intakeProtocol_newest)) = 0
      THEN intake_intakeProtocol_NoReturn
      ELSE intake_intakeProtocol_Latest((intake_intakeProtocol_newest)[(0 + 1)]))
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_inflight' := intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Str);
*)
receiptStatus(rows_2397, b_2397, t_2397) ==
  IF t_2397["slot"] >= b_2397["count"]
  THEN "outside-close"
  ELSE IF ~(rows_2397[(t_2397["slot"] + 1)]["time"] = t_2397["time"]
    /\ sameTracker(rows_2397[(t_2397["slot"] + 1)], t_2397))
  THEN "slot-conflict"
  ELSE IF sameTracker(b_2397["effective"][t_2397["voter"]], t_2397)
  THEN "counted"
  ELSE "superseded"

(*
  @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_admit(intake_intakeProtocol_b_2289, intake_intakeProtocol_c_2289,
intake_intakeProtocol_roll_2289, intake_intakeProtocol_start_2289, intake_intakeProtocol_stop_2289) ==
  IF intake_intakeProtocol_b_2289["error"] /= ""
  THEN intake_intakeProtocol_b_2289
  ELSE IF ~(intake_intakeProtocol_start_2289
      <= intake_intakeProtocol_c_2289["time"]
    /\ intake_intakeProtocol_c_2289["time"] < intake_intakeProtocol_stop_2289)
  THEN [ intake_intakeProtocol_b_2289 EXCEPT !["error"] = "invalid-receipt" ]
  ELSE IF ~(intake_intakeProtocol_c_2289["slot"]
      = intake_intakeProtocol_b_2289["count"]
    /\ intake_intakeProtocol_b_2289["lastTime"]
      <= intake_intakeProtocol_c_2289["time"])
  THEN [ intake_intakeProtocol_b_2289 EXCEPT !["error"] = "invalid-order" ]
  ELSE IF ~(intake_intakeProtocol_c_2289["voter"]
    \in intake_intakeProtocol_roll_2289)
  THEN [ intake_intakeProtocol_b_2289 EXCEPT !["error"] = "invalid-admission" ]
  ELSE IF intake_intakeProtocol_c_2289["revision"]
    /= intake_intakeProtocol_nextRevision(intake_intakeProtocol_b_2289[
      "effective"
    ], intake_intakeProtocol_c_2289["voter"])
  THEN [ intake_intakeProtocol_b_2289 EXCEPT !["error"] = "revision-conflict" ]
  ELSE [error |-> "",
    count |-> intake_intakeProtocol_b_2289["count"] + 1,
    lastTime |-> intake_intakeProtocol_c_2289["time"],
    effective |->
      LET (*
        @type: (() => (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __quint_var1 == intake_intakeProtocol_b_2289["effective"]
      IN
      LET (*@type: (() => Set(Str)); *) __quint_var2 == DOMAIN __quint_var1 IN
      [
        __quint_var3 \in
          {intake_intakeProtocol_c_2289["voter"]} \union __quint_var2 |->
          IF __quint_var3 = intake_intakeProtocol_c_2289["voter"]
          THEN intake_intakeProtocol_c_2289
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
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_freezeInterrupted ==
  intake_intakeProtocol_now >= intake_intakeProtocol_STOP
    /\ intake_intakeProtocol_frozen' := TRUE
    /\ intake_intakeProtocol_reply' := intake_intakeProtocol_Quiet
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_inflight' := intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_issued' := intake_intakeProtocol_issued
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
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
intake_intakeProtocol_storageRollback(intake_intakeProtocol_keep_687) ==
  intake_intakeProtocol_keep_687 < Len(intake_intakeProtocol_log)
    /\ intake_intakeProtocol_log'
      := SubSeq(intake_intakeProtocol_log, (0 + 1), intake_intakeProtocol_keep_687)
    /\ intake_intakeProtocol_frozen' := FALSE
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_None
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
  \A intake_intakeProtocol_r_1153 \in intake_intakeProtocol_issued:
    intake_intakeProtocol_r_1153["slot"] < Len(intake_intakeProtocol_log)
      /\ intake_intakeProtocol_log[(intake_intakeProtocol_r_1153["slot"] + 1)]
        = intake_intakeProtocol_r_1153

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
  \A intake_intakeProtocol_i_884 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var4 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var4 = {}
  THEN {}
  ELSE (__quint_var4 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_log[(intake_intakeProtocol_i_884 + 1)]["slot"]
      = intake_intakeProtocol_i_884

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_revisionsInOrder ==
  \A intake_intakeProtocol_v_914 \in intake_intakeProtocol_VOTERS:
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
        __QUINT_LAMBDA13(intake_intakeProtocol_c_896) ==
          intake_intakeProtocol_c_896["voter"] = intake_intakeProtocol_v_914
        IN
        __QUINT_LAMBDA13(__QUINT_LAMBDA14)
        THEN Append(__quint_var5, __QUINT_LAMBDA14)
        ELSE __quint_var5
      IN
      ApaFoldSeqLeft(__QUINT_LAMBDA15, <<>>, intake_intakeProtocol_log))
    IN
    \A intake_intakeProtocol_i_911 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var6 == DOMAIN intake_intakeProtocol_mine
    IN
    IF __quint_var6 = {}
    THEN {}
    ELSE (__quint_var6 \union {0}) \ {(Len((intake_intakeProtocol_mine)))}:
      (intake_intakeProtocol_mine)[(intake_intakeProtocol_i_911 + 1)][
        "revision"
      ]
        = intake_intakeProtocol_i_911 + 1

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_onlyTheRoll ==
  \A intake_intakeProtocol_i_927 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var7 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var7 = {}
  THEN {}
  ELSE (__quint_var7 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_log[(intake_intakeProtocol_i_927 + 1)]["voter"]
      \in intake_intakeProtocol_VOTERS

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
intake_intakeProtocol_packetOf(intake_intakeProtocol_c_2562) ==
  [voter |-> intake_intakeProtocol_c_2562["voter"],
    revision |-> intake_intakeProtocol_c_2562["revision"],
    ballot |-> intake_intakeProtocol_c_2562["ballot"],
    flaw |-> intake_intakeProtocol_Sound]

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_insideTheWindow ==
  \A intake_intakeProtocol_i_1115 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var10 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var10 = {}
  THEN {}
  ELSE (__quint_var10 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_START
        <= intake_intakeProtocol_log[(intake_intakeProtocol_i_1115 + 1)]["time"]
      /\ intake_intakeProtocol_log[(intake_intakeProtocol_i_1115 + 1)]["time"]
        < intake_intakeProtocol_STOP
      /\ (intake_intakeProtocol_i_1115 = 0
        \/ intake_intakeProtocol_log[(intake_intakeProtocol_i_1115 - 1 + 1)][
          "time"
        ]
          <= intake_intakeProtocol_log[(intake_intakeProtocol_i_1115 + 1)][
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
  \A intake_intakeProtocol_i_1164 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var11 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var11 = {}
  THEN {}
  ELSE (__quint_var11 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_log[(intake_intakeProtocol_i_1164 + 1)]
      \in intake_intakeProtocol_issued

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Str);
*)
intake_intakeProtocol_receiptStatus(intake_intakeProtocol_rows_2397, intake_intakeProtocol_b_2397,
intake_intakeProtocol_t_2397) ==
  IF intake_intakeProtocol_t_2397["slot"]
    >= intake_intakeProtocol_b_2397["count"]
  THEN "outside-close"
  ELSE IF ~(intake_intakeProtocol_rows_2397[
      (intake_intakeProtocol_t_2397["slot"] + 1)
    ][
      "time"
    ]
      = intake_intakeProtocol_t_2397["time"]
    /\ intake_intakeProtocol_sameTracker(intake_intakeProtocol_rows_2397[
      (intake_intakeProtocol_t_2397["slot"] + 1)
    ], intake_intakeProtocol_t_2397))
  THEN "slot-conflict"
  ELSE IF intake_intakeProtocol_sameTracker(intake_intakeProtocol_b_2397[
    "effective"
  ][
    intake_intakeProtocol_t_2397["voter"]
  ], intake_intakeProtocol_t_2397)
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
      __QUINT_LAMBDA16(intake_intakeProtocol_c_1208) ==
        (intake_intakeProtocol_c_1208["slot"] < Len(intake_intakeProtocol_log)
            /\ intake_intakeProtocol_log[
              (intake_intakeProtocol_c_1208["slot"] + 1)
            ]
              = intake_intakeProtocol_c_1208)
          /\ intake_intakeProtocol_c_1208["revision"]
            = intake_intakeProtocol_latestRevision(intake_intakeProtocol_log, intake_intakeProtocol_c_1208[
              "voter"
            ])
      IN
      __QUINT_LAMBDA16((VariantGetUnsafe("Latest", intake_intakeProtocol_reply)))
    [] OTHER
      -> (LET (*
        @type: ((g) => Bool);
      *)
      __QUINT_LAMBDA17(intake_intakeProtocol___1211) == TRUE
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
intake_intakeProtocol_precheck(intake_intakeProtocol_rules_2651, intake_intakeProtocol_rows_2651,
intake_intakeProtocol_p_2651) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  intake_intakeProtocol_old ==
    intake_intakeProtocol_stored(intake_intakeProtocol_rows_2651, intake_intakeProtocol_p_2651[
      "voter"
    ], intake_intakeProtocol_p_2651["revision"])
  IN
  IF ~(intake_intakeProtocol_p_2651["voter"]
    \in intake_intakeProtocol_rules_2651["roll"])
  THEN intake_intakeProtocol_Refuse("unknown-key")
  ELSE IF intake_intakeProtocol_p_2651["flaw"] = intake_intakeProtocol_Unsigned
  THEN intake_intakeProtocol_Refuse("invalid-voter-signature")
  ELSE IF Len((intake_intakeProtocol_old)) > 0
  THEN intake_intakeProtocol_retried((intake_intakeProtocol_old)[(0 + 1)], intake_intakeProtocol_p_2651)
  ELSE IF intake_intakeProtocol_p_2651["revision"]
    /= intake_intakeProtocol_latestRevision(intake_intakeProtocol_rows_2651, intake_intakeProtocol_p_2651[
      "voter"
    ])
      + 1
  THEN intake_intakeProtocol_Refuse("revision-conflict")
  ELSE intake_intakeProtocol_Verify

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
intake_intakeProtocol_transact(intake_intakeProtocol_rules_2761, intake_intakeProtocol_rows_2761,
intake_intakeProtocol_isFrozen_2761, intake_intakeProtocol_time_2761, intake_intakeProtocol_p_2761) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  intake_intakeProtocol_old ==
    intake_intakeProtocol_stored(intake_intakeProtocol_rows_2761, intake_intakeProtocol_p_2761[
      "voter"
    ], intake_intakeProtocol_p_2761["revision"])
  IN
  LET (*
    @type: (() => Int);
  *)
  intake_intakeProtocol_n == Len(intake_intakeProtocol_rows_2761)
  IN
  IF intake_intakeProtocol_p_2761["flaw"] = intake_intakeProtocol_BadProof
  THEN intake_intakeProtocol_Refuse("invalid-contest-proof")
  ELSE IF Len((intake_intakeProtocol_old)) > 0
  THEN intake_intakeProtocol_retried((intake_intakeProtocol_old)[(0 + 1)], intake_intakeProtocol_p_2761)
  ELSE IF (intake_intakeProtocol_isFrozen_2761
      \/ intake_intakeProtocol_time_2761
        < intake_intakeProtocol_rules_2761["start"])
    \/ intake_intakeProtocol_time_2761
      >= intake_intakeProtocol_rules_2761["stop"]
  THEN intake_intakeProtocol_Refuse("outside-window")
  ELSE IF intake_intakeProtocol_n > 0
    /\ intake_intakeProtocol_time_2761
      < intake_intakeProtocol_rows_2761[(intake_intakeProtocol_n - 1 + 1)][
        "time"
      ]
  THEN intake_intakeProtocol_Refuse("invalid-clock-or-size")
  ELSE IF intake_intakeProtocol_p_2761["revision"]
    /= intake_intakeProtocol_latestRevision(intake_intakeProtocol_rows_2761, intake_intakeProtocol_p_2761[
      "voter"
    ])
      + 1
  THEN intake_intakeProtocol_Refuse("revision-conflict")
  ELSE intake_intakeProtocol_Admit([slot |-> intake_intakeProtocol_n,
    time |-> intake_intakeProtocol_time_2761,
    voter |-> intake_intakeProtocol_p_2761["voter"],
    revision |-> intake_intakeProtocol_p_2761["revision"],
    ballot |-> intake_intakeProtocol_p_2761["ballot"]])

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
intake_intakeProtocol_replay(intake_intakeProtocol_rows_2314, intake_intakeProtocol_roll_2314,
intake_intakeProtocol_start_2314, intake_intakeProtocol_stop_2314) ==
  (LET (*
    @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
  *)
  __QUINT_LAMBDA12(intake_intakeProtocol_b_2312, intake_intakeProtocol_c_2312) ==
    intake_intakeProtocol_admit(intake_intakeProtocol_b_2312, intake_intakeProtocol_c_2312,
    intake_intakeProtocol_roll_2314, intake_intakeProtocol_start_2314, intake_intakeProtocol_stop_2314)
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA12, (intake_intakeProtocol_emptyBoard), intake_intakeProtocol_rows_2314))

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
      intake_intakeProtocol_quintTupledLambdaParam126_139[3]
    IN
    LET (*
      @type: (() => Int);
    *)
    intake_intakeProtocol_r ==
      intake_intakeProtocol_quintTupledLambdaParam126_139[2]
    IN
    LET (*
      @type: (() => Str);
    *)
    intake_intakeProtocol_v ==
      intake_intakeProtocol_quintTupledLambdaParam126_139[1]
    IN
    [voter |-> intake_intakeProtocol_v,
      revision |-> intake_intakeProtocol_r,
      ballot |-> intake_intakeProtocol_b,
      flaw |-> intake_intakeProtocol_Sound]):
      intake_intakeProtocol_quintTupledLambdaParam126_139 \in
        intake_intakeProtocol_SIGNERS
          \X intake_intakeProtocol_REVISIONS
          \X intake_intakeProtocol_BALLOTS
  }
    \union {
      (LET (*
        @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
      *)
      intake_intakeProtocol_f ==
        intake_intakeProtocol_quintTupledLambdaParam161_178[4]
      IN
      LET (*
        @type: (() => Str);
      *)
      intake_intakeProtocol_b ==
        intake_intakeProtocol_quintTupledLambdaParam161_178[3]
      IN
      LET (*
        @type: (() => Int);
      *)
      intake_intakeProtocol_r ==
        intake_intakeProtocol_quintTupledLambdaParam161_178[2]
      IN
      LET (*
        @type: (() => Str);
      *)
      intake_intakeProtocol_v ==
        intake_intakeProtocol_quintTupledLambdaParam161_178[1]
      IN
      [voter |-> intake_intakeProtocol_v,
        revision |-> intake_intakeProtocol_r,
        ballot |-> intake_intakeProtocol_b,
        flaw |-> intake_intakeProtocol_f]):
        intake_intakeProtocol_quintTupledLambdaParam161_178 \in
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
intake_intakeProtocol_receive(intake_intakeProtocol_c_328, intake_intakeProtocol_p_328) ==
  LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  intake_intakeProtocol_verdict ==
    intake_intakeProtocol_precheck((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
    intake_intakeProtocol_p_328)
  IN
  (\A intake_intakeProtocol_j_280 \in intake_intakeProtocol_inflight:
      intake_intakeProtocol_j_280["conn"] /= intake_intakeProtocol_c_328)
    /\ intake_intakeProtocol_inflight'
      := (IF intake_intakeProtocol_verdict = intake_intakeProtocol_Verify
      THEN intake_intakeProtocol_inflight
        \union {[conn |-> intake_intakeProtocol_c_328,
          packet |-> intake_intakeProtocol_p_328]}
      ELSE intake_intakeProtocol_inflight)
    /\ intake_intakeProtocol_reply'
      := intake_intakeProtocol_replyOf((intake_intakeProtocol_verdict))
    /\ intake_intakeProtocol_issued'
      := intake_intakeProtocol_issued
        \union intake_intakeProtocol_receipts((intake_intakeProtocol_replyOf((intake_intakeProtocol_verdict))))
    /\ intake_intakeProtocol_log' := intake_intakeProtocol_log
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen
    /\ intake_intakeProtocol_admittedLate' := intake_intakeProtocol_admittedLate

(*
  @type: (({ conn: Int, packet: { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str } }) => Bool);
*)
intake_intakeProtocol_commit(intake_intakeProtocol_job_392) ==
  LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  intake_intakeProtocol_verdict ==
    intake_intakeProtocol_transact((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
    intake_intakeProtocol_frozen, intake_intakeProtocol_now, intake_intakeProtocol_job_392[
      "packet"
    ])
  IN
  intake_intakeProtocol_job_392 \in intake_intakeProtocol_inflight
    /\ intake_intakeProtocol_inflight'
      := intake_intakeProtocol_inflight \ {intake_intakeProtocol_job_392}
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
    /\ intake_intakeProtocol_frozen' := intake_intakeProtocol_frozen
    /\ intake_intakeProtocol_terminal' := intake_intakeProtocol_terminal
    /\ intake_intakeProtocol_now' := intake_intakeProtocol_now
    /\ intake_intakeProtocol_deadlineSeen' := intake_intakeProtocol_deadlineSeen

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
  \A intake_intakeProtocol_i_1011 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var8 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var8 = {}
  THEN {}
  ELSE (__quint_var8 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    intake_intakeProtocol_precheck((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
      (intake_intakeProtocol_packetOf(intake_intakeProtocol_log[
        (intake_intakeProtocol_i_1011 + 1)
      ])))
        = intake_intakeProtocol_Again(intake_intakeProtocol_log[
          (intake_intakeProtocol_i_1011 + 1)
        ])
      /\ intake_intakeProtocol_transact((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
      intake_intakeProtocol_frozen, intake_intakeProtocol_now, (intake_intakeProtocol_packetOf(intake_intakeProtocol_log[
        (intake_intakeProtocol_i_1011 + 1)
      ])))
        = intake_intakeProtocol_Again(intake_intakeProtocol_log[
          (intake_intakeProtocol_i_1011 + 1)
        ])

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_usedRevisionRefused ==
  \A intake_intakeProtocol_i_1077 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var9 == DOMAIN intake_intakeProtocol_log
  IN
  IF __quint_var9 = {}
  THEN {}
  ELSE (__quint_var9 \union {0}) \ {(Len(intake_intakeProtocol_log))}:
    \A intake_intakeProtocol_p_1075 \in {
      intake_intakeProtocol_p_1049 \in intake_intakeProtocol_PACKETS:
        intake_intakeProtocol_p_1049["voter"]
            = intake_intakeProtocol_log[(intake_intakeProtocol_i_1077 + 1)][
              "voter"
            ]
          /\ intake_intakeProtocol_p_1049["revision"]
            = intake_intakeProtocol_log[(intake_intakeProtocol_i_1077 + 1)][
              "revision"
            ]
          /\ intake_intakeProtocol_p_1049
            /= intake_intakeProtocol_packetOf(intake_intakeProtocol_log[
              (intake_intakeProtocol_i_1077 + 1)
            ])
          /\ intake_intakeProtocol_p_1049["flaw"]
            /= intake_intakeProtocol_Unsigned
    }:
      intake_intakeProtocol_precheck((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
        intake_intakeProtocol_p_1075)
          = intake_intakeProtocol_Refuse("revision-conflict")
        /\ (intake_intakeProtocol_p_1075["flaw"]
            = intake_intakeProtocol_BadProof
          \/ intake_intakeProtocol_transact((intake_intakeProtocol_RULES), intake_intakeProtocol_log,
          intake_intakeProtocol_frozen, intake_intakeProtocol_now, intake_intakeProtocol_p_1075)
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
    /\ (\A intake_intakeProtocol_v_977 \in intake_intakeProtocol_VOTERS:
      LET (*
        @type: (() => Int);
      *)
      intake_intakeProtocol_m ==
        intake_intakeProtocol_latestRevision(intake_intakeProtocol_log, intake_intakeProtocol_v_977)
      IN
      IF intake_intakeProtocol_m = 0
      THEN ~(intake_intakeProtocol_v_977
        \in DOMAIN ((intake_intakeProtocol_board)["effective"]))
      ELSE intake_intakeProtocol_v_977
          \in DOMAIN ((intake_intakeProtocol_board)["effective"])
        /\ intake_intakeProtocol_stored(intake_intakeProtocol_log, intake_intakeProtocol_v_977,
        (intake_intakeProtocol_m))
          = <<
            (intake_intakeProtocol_board)["effective"][
              intake_intakeProtocol_v_977
            ]
          >>)

(*
  @type: (() => Bool);
*)
intake_intakeProtocol_receiptsVerify ==
  \A intake_intakeProtocol_r_1177 \in intake_intakeProtocol_issued:
    intake_intakeProtocol_receiptStatus(intake_intakeProtocol_log, (intake_intakeProtocol_board),
    intake_intakeProtocol_r_1177)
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
