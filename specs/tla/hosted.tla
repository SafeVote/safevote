-------------------------------- MODULE hosted --------------------------------

EXTENDS Integers, Sequences, FiniteSets, TLC, Apalache, Variants

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: ((Int, Int, Str, Int, Str) => { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
*)
row(s_2333, t_2333, v_2333, r_2333, b_2333) ==
  [slot |-> s_2333,
    time |-> t_2333,
    voter |-> v_2333,
    revision |-> r_2333,
    ballot |-> b_2333]

VARIABLE
  (*
    @type: (Str -> Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
  *)
  hosted_hostedProtocol_stage

(*
  @type: (() => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
*)
hosted_hostedProtocol_Idle == Variant("Idle", [tag |-> "UNIT"])

VARIABLE
  (*
    @type: Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int });
  *)
  hosted_hostedProtocol_evidence

VARIABLE
  (*
    @type: Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
  *)
  hosted_hostedProtocol_rows

VARIABLE
  (*
    @type: Bool;
  *)
  hosted_hostedProtocol_frozen

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
*)
hosted_hostedProtocol_Fetched(hosted_hostedProtocol___FetchedParam_49) ==
  Variant("Fetched", hosted_hostedProtocol___FetchedParam_49)

VARIABLE
  (*
    @type: Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str);
  *)
  hosted_hostedProtocol_reply

(*
  @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_Quiet == Variant("Quiet", [tag |-> "UNIT"])

VARIABLE
  (*
    @type: Bool;
  *)
  hosted_hostedProtocol_ended

VARIABLE
  (*
    @type: (Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int });
  *)
  hosted_hostedProtocol_archive

VARIABLE
  (*
    @type: Int;
  *)
  hosted_hostedProtocol_signed

VARIABLE
  (*
    @type: Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int });
  *)
  hosted_hostedProtocol_released

VARIABLE
  (*
    @type: None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
  *)
  hosted_hostedProtocol_checkpoint

VARIABLE
  (*
    @type: Bool;
  *)
  hosted_hostedProtocol_deadlineSeen

VARIABLE
  (*
    @type: Bool;
  *)
  hosted_hostedProtocol_reservedLate

VARIABLE
  (*
    @type: Int;
  *)
  hosted_hostedProtocol_now

(*
  @type: (({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
*)
hosted_hostedProtocol_Retained(hosted_hostedProtocol___RetainedParam_67) ==
  Variant("Retained", hosted_hostedProtocol___RetainedParam_67)

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
*)
hosted_hostedProtocol_Missing(hosted_hostedProtocol___MissingParam_55) ==
  Variant("Missing", hosted_hostedProtocol___MissingParam_55)

(*
  @type: (() => Int);
*)
hosted_hostedProtocol_MAX_SIGNATURES == 8

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
*)
hosted_hostedProtocol_Created(hosted_hostedProtocol___CreatedParam_61) ==
  Variant("Created", hosted_hostedProtocol___CreatedParam_61)

(*
  @type: ((Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_Refused(hosted_hostedProtocol___RefusedParam_99) ==
  Variant("Refused", hosted_hostedProtocol___RefusedParam_99)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } })) => Str);
*)
hosted_hostedProtocol_confirmRefusal(hosted_hostedProtocol_held_1279, hosted_hostedProtocol_kept_1279,
hosted_hostedProtocol_s_1279) ==
  CASE VariantTag(hosted_hostedProtocol_s_1279) = "Retained"
      -> LET (*
        @type: (({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }) => Str);
      *)
      __QUINT_LAMBDA16(hosted_hostedProtocol_got_1274) ==
        IF hosted_hostedProtocol_got_1274["object"]["row"]
          /= hosted_hostedProtocol_got_1274["row"]
        THEN "archive-conflict"
        ELSE IF hosted_hostedProtocol_got_1274["row"]["slot"]
            >= Len(hosted_hostedProtocol_held_1279)
          \/ hosted_hostedProtocol_got_1274["row"]["slot"]
            > Len(hosted_hostedProtocol_kept_1279)
        THEN "out-of-order"
        ELSE IF hosted_hostedProtocol_got_1274["object"]["row"]
          /= hosted_hostedProtocol_held_1279[
            (hosted_hostedProtocol_got_1274["row"]["slot"] + 1)
          ]
        THEN "archive-mismatch"
        ELSE IF hosted_hostedProtocol_got_1274["row"]["slot"]
            < Len(hosted_hostedProtocol_kept_1279)
          /\ hosted_hostedProtocol_kept_1279[
            (hosted_hostedProtocol_got_1274["row"]["slot"] + 1)
          ]
            /= hosted_hostedProtocol_got_1274["object"]
        THEN "conflicting-archive"
        ELSE ""
      IN
      __QUINT_LAMBDA16((VariantGetUnsafe("Retained", hosted_hostedProtocol_s_1279)))
    [] OTHER
      -> (LET (*
        @type: ((i) => Str);
      *)
      __QUINT_LAMBDA17(hosted_hostedProtocol___1277) == "not-retained"
      IN
      __QUINT_LAMBDA17({}))

(*
  @type: (() => Set(Str));
*)
hosted_hostedProtocol_WORKERS == { "w1", "w2" }

(*
  @type: (() => None({ tag: Str }) | Some(k));
*)
hosted_hostedProtocol_None == Variant("None", [tag |-> "UNIT"])

(*
  @type: (() => Int);
*)
hosted_hostedProtocol_HORIZON == 4

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str, Int) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
hosted_hostedProtocol_stored(hosted_hostedProtocol_rows_3613, hosted_hostedProtocol_voter_3613,
hosted_hostedProtocol_revision_3613) ==
  (LET (*
    @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  __QUINT_LAMBDA22(__quint_var3, __QUINT_LAMBDA21) ==
    IF LET (*
      @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
    *)
    __QUINT_LAMBDA20(hosted_hostedProtocol_c_3611) ==
      hosted_hostedProtocol_c_3611["voter"] = hosted_hostedProtocol_voter_3613
        /\ hosted_hostedProtocol_c_3611["revision"]
          = hosted_hostedProtocol_revision_3613
    IN
    __QUINT_LAMBDA20(__QUINT_LAMBDA21)
    THEN Append(__quint_var3, __QUINT_LAMBDA21)
    ELSE __quint_var3
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA22, <<>>, hosted_hostedProtocol_rows_3613))

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
hosted_hostedProtocol_Unsigned == Variant("Unsigned", [tag |-> "UNIT"])

(*
  @type: (() => Set(Str));
*)
hosted_hostedProtocol_VOTERS == { "alice", "bob" }

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
hosted_hostedProtocol_BadProof == Variant("BadProof", [tag |-> "UNIT"])

(*
  @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_Accepted(hosted_hostedProtocol___AcceptedParam_93) ==
  Variant("Accepted", hosted_hostedProtocol___AcceptedParam_93)

(*
  @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_Pending == Variant("Pending", [tag |-> "UNIT"])

(*
  @type: (() => Int);
*)
hosted_hostedProtocol_START == 1

(*
  @type: (() => Int);
*)
hosted_hostedProtocol_STOP == 3

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str) => Int);
*)
hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_rows_3643, hosted_hostedProtocol_voter_3643) ==
  (LET (*
    @type: ((Int, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Int);
  *)
  __QUINT_LAMBDA23(hosted_hostedProtocol_m_3641, hosted_hostedProtocol_c_3641) ==
    IF hosted_hostedProtocol_c_3641["voter"] = hosted_hostedProtocol_voter_3643
      /\ hosted_hostedProtocol_c_3641["revision"] > hosted_hostedProtocol_m_3641
    THEN hosted_hostedProtocol_c_3641["revision"]
    ELSE hosted_hostedProtocol_m_3641
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA23, 0, hosted_hostedProtocol_rows_3643))

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
hosted_hostedProtocol_Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: ((Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str)) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
*)
hosted_hostedProtocol_tickets(hosted_hostedProtocol_o_721) ==
  CASE VariantTag(hosted_hostedProtocol_o_721) = "Accepted"
      -> LET (*
        @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
      *)
      __QUINT_LAMBDA24(hosted_hostedProtocol_t_713) ==
        {hosted_hostedProtocol_t_713}
      IN
      __QUINT_LAMBDA24((VariantGetUnsafe("Accepted", hosted_hostedProtocol_o_721)))
    [] VariantTag(hosted_hostedProtocol_o_721) = "Latest"
      -> LET (*
        @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
      *)
      __QUINT_LAMBDA25(hosted_hostedProtocol_t_716) ==
        {hosted_hostedProtocol_t_716}
      IN
      __QUINT_LAMBDA25((VariantGetUnsafe("Latest", hosted_hostedProtocol_o_721)))
    [] OTHER
      -> (LET (*
        @type: ((l) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
      *)
      __QUINT_LAMBDA26(hosted_hostedProtocol___719) == {}
      IN
      __QUINT_LAMBDA26({}))

(*
  @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_NoReturn == Variant("NoReturn", [tag |-> "UNIT"])

(*
  @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_Latest(hosted_hostedProtocol___LatestParam_105) ==
  Variant("Latest", hosted_hostedProtocol___LatestParam_105)

(*
  @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
*)
hosted_hostedProtocol_Whole(hosted_hostedProtocol___WholeParam_132) ==
  Variant("Whole", hosted_hostedProtocol___WholeParam_132)

(*
  @type: ((Str) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
*)
hosted_hostedProtocol_Failed(hosted_hostedProtocol___FailedParam_138) ==
  Variant("Failed", hosted_hostedProtocol___FailedParam_138)

(*
  @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
hosted_hostedProtocol_emptyBoard ==
  [error |-> "", count |-> 0, lastTime |-> 0, effective |-> SetAsFun({})]

(*
  @type: (((Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str) => Int);
*)
hosted_hostedProtocol_nextRevision(hosted_hostedProtocol_effective_3282, hosted_hostedProtocol_voter_3282) ==
  IF hosted_hostedProtocol_voter_3282
    \in DOMAIN hosted_hostedProtocol_effective_3282
  THEN hosted_hostedProtocol_effective_3282[hosted_hostedProtocol_voter_3282][
    "revision"
  ]
    + 1
  ELSE 1

(*
  @type: ((m) => None({ tag: Str }) | Some(m));
*)
hosted_hostedProtocol_Some(hosted_hostedProtocol___SomeParam_3230) ==
  Variant("Some", hosted_hostedProtocol___SomeParam_3230)

(*
  @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_Exported(hosted_hostedProtocol___ExportedParam_115) ==
  Variant("Exported", hosted_hostedProtocol___ExportedParam_115)

(*
  @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_Recovered(hosted_hostedProtocol___RecoveredParam_121) ==
  Variant("Recovered", hosted_hostedProtocol___RecoveredParam_121)

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
BadProof == Variant("BadProof", [tag |-> "UNIT"])

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
Unsigned == Variant("Unsigned", [tag |-> "UNIT"])

(*
  @type: ((Str) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Refuse(hosted_hostedProtocol___RefuseParam_3587) ==
  Variant("Refuse", hosted_hostedProtocol___RefuseParam_3587)

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Again(hosted_hostedProtocol___AgainParam_3581) ==
  Variant("Again", hosted_hostedProtocol___AgainParam_3581)

(*
  @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Verify == Variant("Verify", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Admit(hosted_hostedProtocol___AdmitParam_3575) ==
  Variant("Admit", hosted_hostedProtocol___AdmitParam_3575)

(*
  @type: (() => None({ tag: Str }) | Some(n));
*)
None == Variant("None", [tag |-> "UNIT"])

(*
  @type: (() => Set(Str));
*)
hosted_hostedProtocol_STRANGERS == {"mallory"}

(*
  @type: (() => Int);
*)
hosted_hostedProtocol_MAX_REVISION == 3

(*
  @type: (() => Set(Str));
*)
hosted_hostedProtocol_BALLOTS == { "x", "y" }

(*
  @type: (() => Set(Str));
*)
hosted_hostedProtocol_FLAWED == {"x"}

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str })) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
hosted_hostedProtocol_rowsAfter(hosted_hostedProtocol_rows_3912, hosted_hostedProtocol_v_3912) ==
  CASE VariantTag(hosted_hostedProtocol_v_3912) = "Admit"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA60(hosted_hostedProtocol_c_3907) ==
        Append(hosted_hostedProtocol_rows_3912, hosted_hostedProtocol_c_3907)
      IN
      __QUINT_LAMBDA60((VariantGetUnsafe("Admit", hosted_hostedProtocol_v_3912)))
    [] OTHER
      -> (LET (*
        @type: ((r) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA61(hosted_hostedProtocol___3910) ==
        hosted_hostedProtocol_rows_3912
      IN
      __QUINT_LAMBDA61({}))

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_sameTracker(hosted_hostedProtocol_a_3445, hosted_hostedProtocol_b_3445) ==
  (hosted_hostedProtocol_a_3445["voter"] = hosted_hostedProtocol_b_3445["voter"]
      /\ hosted_hostedProtocol_a_3445["revision"]
        = hosted_hostedProtocol_b_3445["revision"])
    /\ hosted_hostedProtocol_a_3445["ballot"]
      = hosted_hostedProtocol_b_3445["ballot"]

(*
  @type: ((Str, Int, Str) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
sound(v_2309, r_2309, b_2309) ==
  [voter |-> v_2309, revision |-> r_2309, ballot |-> b_2309, flaw |-> Sound]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_primaryUnchanged ==
  hosted_hostedProtocol_rows' := hosted_hostedProtocol_rows
    /\ hosted_hostedProtocol_evidence' := hosted_hostedProtocol_evidence
    /\ hosted_hostedProtocol_frozen' := hosted_hostedProtocol_frozen
    /\ hosted_hostedProtocol_ended' := hosted_hostedProtocol_ended

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_archiveUnchanged ==
  hosted_hostedProtocol_archive' := hosted_hostedProtocol_archive
    /\ hosted_hostedProtocol_signed' := hosted_hostedProtocol_signed

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_deadlineUnchanged ==
  hosted_hostedProtocol_deadlineSeen' := hosted_hostedProtocol_deadlineSeen
    /\ hosted_hostedProtocol_reservedLate' := hosted_hostedProtocol_reservedLate

(*
  @type: (() => { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int });
*)
t0 == [row |-> row(0, 1, "alice", 1, "x"), salt |-> 0]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_init ==
  hosted_hostedProtocol_rows = <<>>
    /\ hosted_hostedProtocol_evidence = <<>>
    /\ hosted_hostedProtocol_frozen = FALSE
    /\ hosted_hostedProtocol_ended = FALSE
    /\ hosted_hostedProtocol_archive = SetAsFun({})
    /\ hosted_hostedProtocol_signed = 0
    /\ hosted_hostedProtocol_stage
      = [
        hosted_hostedProtocol_w_783 \in hosted_hostedProtocol_WORKERS |->
          hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_now = 0
    /\ hosted_hostedProtocol_reply = hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_released = {}
    /\ hosted_hostedProtocol_checkpoint = hosted_hostedProtocol_None
    /\ hosted_hostedProtocol_deadlineSeen = FALSE
    /\ hosted_hostedProtocol_reservedLate = FALSE

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => { reply: Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str), rows: Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) });
*)
hosted_hostedProtocol_submitted(hosted_hostedProtocol_held_498, hosted_hostedProtocol_kept_498,
hosted_hostedProtocol_isFrozen_498, hosted_hostedProtocol_isEnded_498, hosted_hostedProtocol_time_498,
hosted_hostedProtocol_p_498) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_old ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_held_498, hosted_hostedProtocol_p_498[
      "voter"
    ], hosted_hostedProtocol_p_498["revision"])
  IN
  LET (*
    @type: (() => Int);
  *)
  hosted_hostedProtocol_n == Len(hosted_hostedProtocol_held_498)
  IN
  LET (*
    @type: (() => { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
  *)
  hosted_hostedProtocol_row ==
    [slot |-> hosted_hostedProtocol_n,
      time |-> hosted_hostedProtocol_time_498,
      voter |-> hosted_hostedProtocol_p_498["voter"],
      revision |-> hosted_hostedProtocol_p_498["revision"],
      ballot |-> hosted_hostedProtocol_p_498["ballot"]]
  IN
  IF hosted_hostedProtocol_p_498["flaw"] = hosted_hostedProtocol_Unsigned
  THEN [rows |-> hosted_hostedProtocol_held_498,
    reply |-> hosted_hostedProtocol_Refused("invalid-voter-signature")]
  ELSE IF ~(hosted_hostedProtocol_p_498["voter"]
    \in hosted_hostedProtocol_VOTERS)
  THEN [rows |-> hosted_hostedProtocol_held_498,
    reply |-> hosted_hostedProtocol_Refused("unknown-key")]
  ELSE IF hosted_hostedProtocol_p_498["flaw"] = hosted_hostedProtocol_BadProof
  THEN [rows |-> hosted_hostedProtocol_held_498,
    reply |-> hosted_hostedProtocol_Refused("invalid-contest-proof")]
  ELSE IF Len((hosted_hostedProtocol_old)) > 0
  THEN IF (hosted_hostedProtocol_old)[(0 + 1)]["ballot"]
    /= hosted_hostedProtocol_p_498["ballot"]
  THEN [rows |-> hosted_hostedProtocol_held_498,
    reply |-> hosted_hostedProtocol_Refused("revision-conflict")]
  ELSE IF (hosted_hostedProtocol_old)[(0 + 1)]["slot"]
    < Len(hosted_hostedProtocol_kept_498)
  THEN [rows |-> hosted_hostedProtocol_held_498,
    reply |->
      hosted_hostedProtocol_Accepted(hosted_hostedProtocol_kept_498[
        ((hosted_hostedProtocol_old)[(0 + 1)]["slot"] + 1)
      ])]
  ELSE [rows |-> hosted_hostedProtocol_held_498,
    reply |-> hosted_hostedProtocol_Pending]
  ELSE IF ((hosted_hostedProtocol_isFrozen_498
        \/ hosted_hostedProtocol_isEnded_498)
      \/ hosted_hostedProtocol_time_498 < hosted_hostedProtocol_START)
    \/ hosted_hostedProtocol_time_498 >= hosted_hostedProtocol_STOP
  THEN [rows |-> hosted_hostedProtocol_held_498,
    reply |-> hosted_hostedProtocol_Refused("outside-window")]
  ELSE IF hosted_hostedProtocol_n > 0
    /\ hosted_hostedProtocol_time_498
      < hosted_hostedProtocol_held_498[(hosted_hostedProtocol_n - 1 + 1)][
        "time"
      ]
  THEN [rows |-> hosted_hostedProtocol_held_498,
    reply |-> hosted_hostedProtocol_Refused("clock-or-size")]
  ELSE IF hosted_hostedProtocol_p_498["revision"]
    /= hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_held_498, hosted_hostedProtocol_p_498[
      "voter"
    ])
      + 1
  THEN [rows |-> hosted_hostedProtocol_held_498,
    reply |-> hosted_hostedProtocol_Refused("revision-conflict")]
  ELSE [rows |->
      Append(hosted_hostedProtocol_held_498, (hosted_hostedProtocol_row)),
    reply |-> hosted_hostedProtocol_Pending]

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_reservationReadsClock(hosted_hostedProtocol_held_301, hosted_hostedProtocol_p_301) ==
  (hosted_hostedProtocol_p_301["flaw"] = hosted_hostedProtocol_Sound
      /\ hosted_hostedProtocol_p_301["voter"] \in hosted_hostedProtocol_VOTERS)
    /\ Len((hosted_hostedProtocol_stored(hosted_hostedProtocol_held_301, hosted_hostedProtocol_p_301[
      "voter"
    ], hosted_hostedProtocol_p_301["revision"])))
      = 0

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_looked(hosted_hostedProtocol_held_548, hosted_hostedProtocol_kept_548,
hosted_hostedProtocol_v_548) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_newest ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_held_548, hosted_hostedProtocol_v_548,
    (hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_held_548, hosted_hostedProtocol_v_548)))
  IN
  IF ~(hosted_hostedProtocol_v_548 \in hosted_hostedProtocol_VOTERS)
  THEN hosted_hostedProtocol_Refused("unknown-key")
  ELSE IF Len((hosted_hostedProtocol_newest)) = 0
  THEN hosted_hostedProtocol_NoReturn
  ELSE IF (hosted_hostedProtocol_newest)[(0 + 1)]["slot"]
    >= Len(hosted_hostedProtocol_kept_548)
  THEN hosted_hostedProtocol_Pending
  ELSE hosted_hostedProtocol_Latest(hosted_hostedProtocol_kept_548[
    ((hosted_hostedProtocol_newest)[(0 + 1)]["slot"] + 1)
  ])

(*
  @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
hosted_hostedProtocol_admit(hosted_hostedProtocol_b_3390, hosted_hostedProtocol_c_3390,
hosted_hostedProtocol_roll_3390, hosted_hostedProtocol_start_3390, hosted_hostedProtocol_stop_3390) ==
  IF hosted_hostedProtocol_b_3390["error"] /= ""
  THEN hosted_hostedProtocol_b_3390
  ELSE IF ~(hosted_hostedProtocol_start_3390
      <= hosted_hostedProtocol_c_3390["time"]
    /\ hosted_hostedProtocol_c_3390["time"] < hosted_hostedProtocol_stop_3390)
  THEN [ hosted_hostedProtocol_b_3390 EXCEPT !["error"] = "invalid-receipt" ]
  ELSE IF ~(hosted_hostedProtocol_c_3390["slot"]
      = hosted_hostedProtocol_b_3390["count"]
    /\ hosted_hostedProtocol_b_3390["lastTime"]
      <= hosted_hostedProtocol_c_3390["time"])
  THEN [ hosted_hostedProtocol_b_3390 EXCEPT !["error"] = "invalid-order" ]
  ELSE IF ~(hosted_hostedProtocol_c_3390["voter"]
    \in hosted_hostedProtocol_roll_3390)
  THEN [ hosted_hostedProtocol_b_3390 EXCEPT !["error"] = "invalid-admission" ]
  ELSE IF hosted_hostedProtocol_c_3390["revision"]
    /= hosted_hostedProtocol_nextRevision(hosted_hostedProtocol_b_3390[
      "effective"
    ], hosted_hostedProtocol_c_3390["voter"])
  THEN [ hosted_hostedProtocol_b_3390 EXCEPT !["error"] = "revision-conflict" ]
  ELSE [error |-> "",
    count |-> hosted_hostedProtocol_b_3390["count"] + 1,
    lastTime |-> hosted_hostedProtocol_c_3390["time"],
    effective |->
      LET (*
        @type: (() => (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __quint_var4 == hosted_hostedProtocol_b_3390["effective"]
      IN
      LET (*@type: (() => Set(Str)); *) __quint_var5 == DOMAIN __quint_var4 IN
      [
        __quint_var6 \in
          {hosted_hostedProtocol_c_3390["voter"]} \union __quint_var5 |->
          IF __quint_var6 = hosted_hostedProtocol_c_3390["voter"]
          THEN hosted_hostedProtocol_c_3390
          ELSE (__quint_var4)[__quint_var6]
      ]]

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_retried(hosted_hostedProtocol_old_3688, hosted_hostedProtocol_p_3688) ==
  IF hosted_hostedProtocol_p_3688["flaw"] = hosted_hostedProtocol_Sound
    /\ hosted_hostedProtocol_old_3688["ballot"]
      = hosted_hostedProtocol_p_3688["ballot"]
  THEN hosted_hostedProtocol_Again(hosted_hostedProtocol_old_3688)
  ELSE hosted_hostedProtocol_Refuse("revision-conflict")

(*
  @type: (() => { roll: Set(Str), start: Int, stop: Int });
*)
hosted_hostedProtocol_RULES ==
  [roll |-> hosted_hostedProtocol_VOTERS,
    start |-> hosted_hostedProtocol_START,
    stop |-> hosted_hostedProtocol_STOP]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_nothingAfterTheDeadline ==
  ~hosted_hostedProtocol_reservedLate

(*
  @type: (() => Int);
*)
hosted_hostedProtocol_retained == Len(hosted_hostedProtocol_evidence)

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_exportKeepsReleased ==
  CASE VariantTag(hosted_hostedProtocol_checkpoint) = "Some"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Bool);
      *)
      __QUINT_LAMBDA49(hosted_hostedProtocol_summary_2127) ==
        \A hosted_hostedProtocol_t_2122 \in hosted_hostedProtocol_released:
          hosted_hostedProtocol_t_2122["row"]["slot"]
              < Len(hosted_hostedProtocol_summary_2127)
            /\ hosted_hostedProtocol_summary_2127[
              (hosted_hostedProtocol_t_2122["row"]["slot"] + 1)
            ]
              = hosted_hostedProtocol_t_2122
      IN
      __QUINT_LAMBDA49((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
    [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA50(hosted_hostedProtocol___2130) == TRUE
      IN
      __QUINT_LAMBDA50((VariantGetUnsafe("None", hosted_hostedProtocol_checkpoint)))

(*
  @type: (() => Set(Str));
*)
hosted_hostedProtocol_SIGNERS ==
  hosted_hostedProtocol_VOTERS \union hosted_hostedProtocol_STRANGERS

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_slotsContiguous ==
  \A hosted_hostedProtocol_i_1760 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var8 == DOMAIN hosted_hostedProtocol_rows
  IN
  IF __quint_var8 = {}
  THEN {}
  ELSE (__quint_var8 \union {0}) \ {(Len(hosted_hostedProtocol_rows))}:
    hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1760 + 1)]["slot"]
      = hosted_hostedProtocol_i_1760

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_revisionsInOrder ==
  \A hosted_hostedProtocol_v_1790 \in hosted_hostedProtocol_VOTERS:
    LET (*
      @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
    *)
    hosted_hostedProtocol_mine ==
      (LET (*
        @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA59(__quint_var9, __QUINT_LAMBDA58) ==
        IF LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA57(hosted_hostedProtocol_c_1772) ==
          hosted_hostedProtocol_c_1772["voter"] = hosted_hostedProtocol_v_1790
        IN
        __QUINT_LAMBDA57(__QUINT_LAMBDA58)
        THEN Append(__quint_var9, __QUINT_LAMBDA58)
        ELSE __quint_var9
      IN
      ApaFoldSeqLeft(__QUINT_LAMBDA59, <<>>, hosted_hostedProtocol_rows))
    IN
    \A hosted_hostedProtocol_i_1787 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var10 == DOMAIN hosted_hostedProtocol_mine
    IN
    IF __quint_var10 = {}
    THEN {}
    ELSE (__quint_var10 \union {0}) \ {(Len((hosted_hostedProtocol_mine)))}:
      (hosted_hostedProtocol_mine)[(hosted_hostedProtocol_i_1787 + 1)][
        "revision"
      ]
        = hosted_hostedProtocol_i_1787 + 1

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_insideTheWindow ==
  \A hosted_hostedProtocol_i_1828 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var11 == DOMAIN hosted_hostedProtocol_rows
  IN
  IF __quint_var11 = {}
  THEN {}
  ELSE (__quint_var11 \union {0}) \ {(Len(hosted_hostedProtocol_rows))}:
    hosted_hostedProtocol_START
        <= hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1828 + 1)][
          "time"
        ]
      /\ hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1828 + 1)]["time"]
        < hosted_hostedProtocol_STOP
      /\ (hosted_hostedProtocol_i_1828 = 0
        \/ hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1828 - 1 + 1)][
          "time"
        ]
          <= hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1828 + 1)][
            "time"
          ])

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_evidenceIsArchived ==
  \A hosted_hostedProtocol_i_1916 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var12 == DOMAIN hosted_hostedProtocol_evidence
  IN
  IF __quint_var12 = {}
  THEN {}
  ELSE (__quint_var12 \union {0}) \ {(Len(hosted_hostedProtocol_evidence))}:
    hosted_hostedProtocol_i_1916 \in DOMAIN hosted_hostedProtocol_archive
      /\ hosted_hostedProtocol_archive[hosted_hostedProtocol_i_1916]
        = hosted_hostedProtocol_evidence[(hosted_hostedProtocol_i_1916 + 1)]
      /\ hosted_hostedProtocol_evidence[(hosted_hostedProtocol_i_1916 + 1)][
        "row"
      ]
        = hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1916 + 1)]

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
hosted_hostedProtocol_packetOf(hosted_hostedProtocol_c_3663) ==
  [voter |-> hosted_hostedProtocol_c_3663["voter"],
    revision |-> hosted_hostedProtocol_c_3663["revision"],
    ballot |-> hosted_hostedProtocol_c_3663["ballot"],
    flaw |-> hosted_hostedProtocol_Sound]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_oneReceiptPerSlot ==
  \A hosted_hostedProtocol_a_2015 \in hosted_hostedProtocol_released:
    \A hosted_hostedProtocol_b_2013 \in hosted_hostedProtocol_released:
      hosted_hostedProtocol_a_2015["row"]["slot"]
        = hosted_hostedProtocol_b_2013["row"]["slot"]
        => hosted_hostedProtocol_a_2015 = hosted_hostedProtocol_b_2013

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Str);
*)
hosted_hostedProtocol_receiptStatus(hosted_hostedProtocol_rows_3498, hosted_hostedProtocol_b_3498,
hosted_hostedProtocol_t_3498) ==
  IF hosted_hostedProtocol_t_3498["slot"]
    >= hosted_hostedProtocol_b_3498["count"]
  THEN "outside-close"
  ELSE IF ~(hosted_hostedProtocol_rows_3498[
      (hosted_hostedProtocol_t_3498["slot"] + 1)
    ][
      "time"
    ]
      = hosted_hostedProtocol_t_3498["time"]
    /\ hosted_hostedProtocol_sameTracker(hosted_hostedProtocol_rows_3498[
      (hosted_hostedProtocol_t_3498["slot"] + 1)
    ], hosted_hostedProtocol_t_3498))
  THEN "slot-conflict"
  ELSE IF hosted_hostedProtocol_sameTracker(hosted_hostedProtocol_b_3498[
    "effective"
  ][
    hosted_hostedProtocol_t_3498["voter"]
  ], hosted_hostedProtocol_t_3498)
  THEN "counted"
  ELSE "superseded"

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_historyUnchanged ==
  hosted_hostedProtocol_released' := hosted_hostedProtocol_released
    /\ hosted_hostedProtocol_checkpoint' := hosted_hostedProtocol_checkpoint
    /\ hosted_hostedProtocol_deadlineUnchanged

(*
  @type: (() => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
a1 == sound("alice", 1, "x")

(*
  @type: (() => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
a2 == sound("alice", 2, "y")

(*
  @type: (() => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
b1 == sound("bob", 1, "y")

(*
  @type: (({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_submit(hosted_hostedProtocol_p_884) ==
  LET (*
    @type: (() => { reply: Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str), rows: Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) });
  *)
  hosted_hostedProtocol_done ==
    hosted_hostedProtocol_submitted(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
    hosted_hostedProtocol_p_884)
  IN
  LET (*
    @type: (() => Bool);
  *)
  hosted_hostedProtocol_late ==
    hosted_hostedProtocol_reservationReadsClock(hosted_hostedProtocol_rows, hosted_hostedProtocol_p_884)
      /\ hosted_hostedProtocol_now >= hosted_hostedProtocol_STOP
  IN
  hosted_hostedProtocol_rows' := (hosted_hostedProtocol_done)["rows"]
    /\ hosted_hostedProtocol_reply' := (hosted_hostedProtocol_done)["reply"]
    /\ hosted_hostedProtocol_released'
      := hosted_hostedProtocol_released
        \union hosted_hostedProtocol_tickets((hosted_hostedProtocol_done)[
          "reply"
        ])
    /\ hosted_hostedProtocol_ended'
      := (hosted_hostedProtocol_ended \/ hosted_hostedProtocol_late)
    /\ hosted_hostedProtocol_deadlineSeen'
      := (hosted_hostedProtocol_deadlineSeen \/ hosted_hostedProtocol_late)
    /\ hosted_hostedProtocol_reservedLate'
      := (hosted_hostedProtocol_reservedLate
        \/ (hosted_hostedProtocol_deadlineSeen
          /\ (hosted_hostedProtocol_done)["rows"] /= hosted_hostedProtocol_rows))
    /\ hosted_hostedProtocol_evidence' := hosted_hostedProtocol_evidence
    /\ hosted_hostedProtocol_frozen' := hosted_hostedProtocol_frozen
    /\ hosted_hostedProtocol_checkpoint' := hosted_hostedProtocol_checkpoint
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_lookup(hosted_hostedProtocol_v_917) ==
  LET (*
    @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
  *)
  hosted_hostedProtocol_found ==
    hosted_hostedProtocol_looked(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_v_917)
  IN
  hosted_hostedProtocol_reply' := hosted_hostedProtocol_found
    /\ hosted_hostedProtocol_released'
      := hosted_hostedProtocol_released
        \union hosted_hostedProtocol_tickets((hosted_hostedProtocol_found))
    /\ hosted_hostedProtocol_checkpoint' := hosted_hostedProtocol_checkpoint
    /\ hosted_hostedProtocol_deadlineUnchanged
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
hosted_hostedProtocol_replay(hosted_hostedProtocol_rows_3415, hosted_hostedProtocol_roll_3415,
hosted_hostedProtocol_start_3415, hosted_hostedProtocol_stop_3415) ==
  (LET (*
    @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
  *)
  __QUINT_LAMBDA27(hosted_hostedProtocol_b_3413, hosted_hostedProtocol_c_3413) ==
    hosted_hostedProtocol_admit(hosted_hostedProtocol_b_3413, hosted_hostedProtocol_c_3413,
    hosted_hostedProtocol_roll_3415, hosted_hostedProtocol_start_3415, hosted_hostedProtocol_stop_3415)
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA27, (hosted_hostedProtocol_emptyBoard), hosted_hostedProtocol_rows_3415))

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_precheck(hosted_hostedProtocol_rules_3752, hosted_hostedProtocol_rows_3752,
hosted_hostedProtocol_p_3752) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_old ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_rows_3752, hosted_hostedProtocol_p_3752[
      "voter"
    ], hosted_hostedProtocol_p_3752["revision"])
  IN
  IF ~(hosted_hostedProtocol_p_3752["voter"]
    \in hosted_hostedProtocol_rules_3752["roll"])
  THEN hosted_hostedProtocol_Refuse("unknown-key")
  ELSE IF hosted_hostedProtocol_p_3752["flaw"] = hosted_hostedProtocol_Unsigned
  THEN hosted_hostedProtocol_Refuse("invalid-voter-signature")
  ELSE IF Len((hosted_hostedProtocol_old)) > 0
  THEN hosted_hostedProtocol_retried((hosted_hostedProtocol_old)[(0 + 1)], hosted_hostedProtocol_p_3752)
  ELSE IF hosted_hostedProtocol_p_3752["revision"]
    /= hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_rows_3752, hosted_hostedProtocol_p_3752[
      "voter"
    ])
      + 1
  THEN hosted_hostedProtocol_Refuse("revision-conflict")
  ELSE hosted_hostedProtocol_Verify

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_transact(hosted_hostedProtocol_rules_3891, hosted_hostedProtocol_rows_3891,
hosted_hostedProtocol_isFrozen_3891, hosted_hostedProtocol_isEnded_3891, hosted_hostedProtocol_time_3891,
hosted_hostedProtocol_p_3891) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_old ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_rows_3891, hosted_hostedProtocol_p_3891[
      "voter"
    ], hosted_hostedProtocol_p_3891["revision"])
  IN
  LET (*
    @type: (() => Int);
  *)
  hosted_hostedProtocol_n == Len(hosted_hostedProtocol_rows_3891)
  IN
  IF hosted_hostedProtocol_p_3891["flaw"] = hosted_hostedProtocol_BadProof
  THEN hosted_hostedProtocol_Refuse("invalid-contest-proof")
  ELSE IF Len((hosted_hostedProtocol_old)) > 0
  THEN hosted_hostedProtocol_retried((hosted_hostedProtocol_old)[(0 + 1)], hosted_hostedProtocol_p_3891)
  ELSE IF ((hosted_hostedProtocol_isFrozen_3891
        \/ hosted_hostedProtocol_isEnded_3891)
      \/ hosted_hostedProtocol_time_3891
        < hosted_hostedProtocol_rules_3891["start"])
    \/ hosted_hostedProtocol_time_3891
      >= hosted_hostedProtocol_rules_3891["stop"]
  THEN hosted_hostedProtocol_Refuse("outside-window")
  ELSE IF hosted_hostedProtocol_n > 0
    /\ hosted_hostedProtocol_time_3891
      < hosted_hostedProtocol_rows_3891[(hosted_hostedProtocol_n - 1 + 1)][
        "time"
      ]
  THEN hosted_hostedProtocol_Refuse("invalid-clock-or-size")
  ELSE IF hosted_hostedProtocol_p_3891["revision"]
    /= hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_rows_3891, hosted_hostedProtocol_p_3891[
      "voter"
    ])
      + 1
  THEN hosted_hostedProtocol_Refuse("revision-conflict")
  ELSE hosted_hostedProtocol_Admit([slot |-> hosted_hostedProtocol_n,
    time |-> hosted_hostedProtocol_time_3891,
    voter |-> hosted_hostedProtocol_p_3891["voter"],
    revision |-> hosted_hostedProtocol_p_3891["revision"],
    ballot |-> hosted_hostedProtocol_p_3891["ballot"]])

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Str);
*)
hosted_hostedProtocol_hostedCode(hosted_hostedProtocol_held_2240, hosted_hostedProtocol_kept_2240,
hosted_hostedProtocol_isFrozen_2240, hosted_hostedProtocol_isEnded_2240, hosted_hostedProtocol_time_2240,
hosted_hostedProtocol_p_2240) ==
  CASE VariantTag((hosted_hostedProtocol_submitted(hosted_hostedProtocol_held_2240,
    hosted_hostedProtocol_kept_2240, hosted_hostedProtocol_isFrozen_2240, hosted_hostedProtocol_isEnded_2240,
    hosted_hostedProtocol_time_2240, hosted_hostedProtocol_p_2240))[
      "reply"
    ])
      = "Refused"
      -> LET (*
        @type: ((Str) => Str);
      *)
      __QUINT_LAMBDA47(hosted_hostedProtocol_code_2235) ==
        hosted_hostedProtocol_code_2235
      IN
      __QUINT_LAMBDA47((VariantGetUnsafe("Refused", (hosted_hostedProtocol_submitted(hosted_hostedProtocol_held_2240,
      hosted_hostedProtocol_kept_2240, hosted_hostedProtocol_isFrozen_2240, hosted_hostedProtocol_isEnded_2240,
      hosted_hostedProtocol_time_2240, hosted_hostedProtocol_p_2240))[
        "reply"
      ])))
    [] OTHER
      -> (LET (*
        @type: ((p) => Str);
      *)
      __QUINT_LAMBDA48(hosted_hostedProtocol___2238) == ""
      IN
      __QUINT_LAMBDA48({}))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_releasedIsRetained ==
  \A hosted_hostedProtocol_t_1961 \in hosted_hostedProtocol_released:
    hosted_hostedProtocol_t_1961["row"]["slot"] < hosted_hostedProtocol_retained
      /\ hosted_hostedProtocol_evidence[
        (hosted_hostedProtocol_t_1961["row"]["slot"] + 1)
      ]
        = hosted_hostedProtocol_t_1961

(*
  @type: (() => Bool);
*)
q_init == hosted_hostedProtocol_init

(*
  @type: (() => Set({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }));
*)
hosted_hostedProtocol_PACKETS ==
  {
    (LET (*
      @type: (() => Str);
    *)
    hosted_hostedProtocol_b ==
      hosted_hostedProtocol_quintTupledLambdaParam209_222[3]
    IN
    LET (*
      @type: (() => Int);
    *)
    hosted_hostedProtocol_r ==
      hosted_hostedProtocol_quintTupledLambdaParam209_222[2]
    IN
    LET (*
      @type: (() => Str);
    *)
    hosted_hostedProtocol_v ==
      hosted_hostedProtocol_quintTupledLambdaParam209_222[1]
    IN
    [voter |-> hosted_hostedProtocol_v,
      revision |-> hosted_hostedProtocol_r,
      ballot |-> hosted_hostedProtocol_b,
      flaw |-> hosted_hostedProtocol_Sound]):
      hosted_hostedProtocol_quintTupledLambdaParam209_222 \in
        hosted_hostedProtocol_SIGNERS
          \X (1 .. hosted_hostedProtocol_MAX_REVISION)
          \X hosted_hostedProtocol_BALLOTS
  }
    \union {
      (LET (*
        @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
      *)
      hosted_hostedProtocol_f ==
        hosted_hostedProtocol_quintTupledLambdaParam246_263[4]
      IN
      LET (*
        @type: (() => Str);
      *)
      hosted_hostedProtocol_b ==
        hosted_hostedProtocol_quintTupledLambdaParam246_263[3]
      IN
      LET (*
        @type: (() => Int);
      *)
      hosted_hostedProtocol_r ==
        hosted_hostedProtocol_quintTupledLambdaParam246_263[2]
      IN
      LET (*
        @type: (() => Str);
      *)
      hosted_hostedProtocol_v ==
        hosted_hostedProtocol_quintTupledLambdaParam246_263[1]
      IN
      [voter |-> hosted_hostedProtocol_v,
        revision |-> hosted_hostedProtocol_r,
        ballot |-> hosted_hostedProtocol_b,
        flaw |-> hosted_hostedProtocol_f]):
        hosted_hostedProtocol_quintTupledLambdaParam246_263 \in
          hosted_hostedProtocol_SIGNERS
            \X (1 .. hosted_hostedProtocol_MAX_REVISION)
            \X hosted_hostedProtocol_FLAWED
            \X { (hosted_hostedProtocol_Unsigned),
              (hosted_hostedProtocol_BadProof) }
    }

(*
  @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
hosted_hostedProtocol_acknowledged ==
  SubSeq(hosted_hostedProtocol_rows, (0 + 1), (hosted_hostedProtocol_retained))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_archiveHoldsReservedRows ==
  \A hosted_hostedProtocol_s_1939 \in DOMAIN hosted_hostedProtocol_archive:
    hosted_hostedProtocol_s_1939 <= hosted_hostedProtocol_retained
      /\ hosted_hostedProtocol_s_1939 < Len(hosted_hostedProtocol_rows)
      /\ hosted_hostedProtocol_archive[hosted_hostedProtocol_s_1939]["row"]
        = hosted_hostedProtocol_rows[(hosted_hostedProtocol_s_1939 + 1)]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_pendingIsNotAccepted ==
  \A hosted_hostedProtocol_i_1991 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var13 == DOMAIN hosted_hostedProtocol_rows
  IN
  IF __quint_var13 = {}
  THEN {}
  ELSE (__quint_var13 \union {0}) \ {(Len(hosted_hostedProtocol_rows))}:
    hosted_hostedProtocol_submitted(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
    (hosted_hostedProtocol_packetOf(hosted_hostedProtocol_rows[
      (hosted_hostedProtocol_i_1991 + 1)
    ])))
      = [rows |-> hosted_hostedProtocol_rows,
        reply |->
          IF hosted_hostedProtocol_i_1991 < hosted_hostedProtocol_retained
          THEN hosted_hostedProtocol_Accepted(hosted_hostedProtocol_evidence[
            (hosted_hostedProtocol_i_1991 + 1)
          ])
          ELSE hosted_hostedProtocol_Pending]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_frozenBoardIsComplete ==
  (hosted_hostedProtocol_frozen
      => hosted_hostedProtocol_retained = Len(hosted_hostedProtocol_rows))
    /\ (hosted_hostedProtocol_checkpoint /= hosted_hostedProtocol_None
      => hosted_hostedProtocol_frozen
        /\ hosted_hostedProtocol_checkpoint
          = hosted_hostedProtocol_Some(hosted_hostedProtocol_evidence))

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_fetch(hosted_hostedProtocol_w_954) ==
  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_954]
      = hosted_hostedProtocol_Idle
    /\ Len(hosted_hostedProtocol_evidence) < Len(hosted_hostedProtocol_rows)
    /\ ~hosted_hostedProtocol_frozen
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_954] =
            hosted_hostedProtocol_Fetched(hosted_hostedProtocol_rows[
              (Len(hosted_hostedProtocol_evidence) + 1)
            ])
      ]
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_probe(hosted_hostedProtocol_w_1018) ==
  hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1018] =
            CASE VariantTag(hosted_hostedProtocol_stage[
                hosted_hostedProtocol_w_1018
              ])
                = "Fetched"
                -> LET (*
                  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA0(hosted_hostedProtocol_row_988) ==
                  IF hosted_hostedProtocol_row_988["slot"]
                    \in DOMAIN hosted_hostedProtocol_archive
                  THEN hosted_hostedProtocol_Retained([row |->
                      hosted_hostedProtocol_row_988,
                    object |->
                      hosted_hostedProtocol_archive[
                        hosted_hostedProtocol_row_988["slot"]
                      ]])
                  ELSE hosted_hostedProtocol_Missing(hosted_hostedProtocol_row_988)
                IN
                __QUINT_LAMBDA0((VariantGetUnsafe("Fetched", hosted_hostedProtocol_stage[
                  hosted_hostedProtocol_w_1018
                ])))
              [] OTHER
                -> (LET (*
                  @type: ((b) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA1(hosted_hostedProtocol___991) ==
                  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1018]
                IN
                __QUINT_LAMBDA1({}))
      ]
    /\ (CASE VariantTag(hosted_hostedProtocol_stage[
        hosted_hostedProtocol_w_1018
      ])
        = "Fetched"
        -> LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA2(hosted_hostedProtocol___1003) == TRUE
        IN
        __QUINT_LAMBDA2((VariantGetUnsafe("Fetched", hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1018
        ])))
      [] OTHER
        -> (LET (*
          @type: ((a) => Bool);
        *)
        __QUINT_LAMBDA3(hosted_hostedProtocol___1006) == FALSE
        IN
        __QUINT_LAMBDA3({})))
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Str, Bool) => Bool);
*)
hosted_hostedProtocol_write(hosted_hostedProtocol_w_1108, hosted_hostedProtocol_heard_1108) ==
  hosted_hostedProtocol_signed < hosted_hostedProtocol_MAX_SIGNATURES
    /\ (CASE VariantTag(hosted_hostedProtocol_stage[
        hosted_hostedProtocol_w_1108
      ])
        = "Missing"
        -> LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA4(hosted_hostedProtocol___1035) == TRUE
        IN
        __QUINT_LAMBDA4((VariantGetUnsafe("Missing", hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1108
        ])))
      [] OTHER
        -> (LET (*
          @type: ((c) => Bool);
        *)
        __QUINT_LAMBDA5(hosted_hostedProtocol___1038) == FALSE
        IN
        __QUINT_LAMBDA5({})))
    /\ hosted_hostedProtocol_archive'
      := (CASE VariantTag(hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1108
        ])
          = "Missing"
          -> LET (*
            @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => (Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA6(hosted_hostedProtocol_row_1064) ==
            IF hosted_hostedProtocol_row_1064["slot"]
              \in DOMAIN hosted_hostedProtocol_archive
            THEN hosted_hostedProtocol_archive
            ELSE LET (*
              @type: (() => (Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
            *)
            __quint_var0 == hosted_hostedProtocol_archive
            IN
            LET (*
              @type: (() => Set(Int));
            *)
            __quint_var1 == DOMAIN __quint_var0
            IN
            [
              __quint_var2 \in
                {hosted_hostedProtocol_row_1064["slot"]} \union __quint_var1 |->
                IF __quint_var2 = hosted_hostedProtocol_row_1064["slot"]
                THEN [row |-> hosted_hostedProtocol_row_1064,
                  salt |-> hosted_hostedProtocol_signed]
                ELSE (__quint_var0)[__quint_var2]
            ]
          IN
          __QUINT_LAMBDA6((VariantGetUnsafe("Missing", hosted_hostedProtocol_stage[
            hosted_hostedProtocol_w_1108
          ])))
        [] OTHER
          -> (LET (*
            @type: ((d) => (Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA7(hosted_hostedProtocol___1067) ==
            hosted_hostedProtocol_archive
          IN
          __QUINT_LAMBDA7({})))
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1108] =
            CASE VariantTag(hosted_hostedProtocol_stage[
                hosted_hostedProtocol_w_1108
              ])
                = "Missing"
                -> LET (*
                  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA8(hosted_hostedProtocol_row_1086) ==
                  IF hosted_hostedProtocol_heard_1108
                  THEN hosted_hostedProtocol_Created(hosted_hostedProtocol_row_1086)
                  ELSE hosted_hostedProtocol_Idle
                IN
                __QUINT_LAMBDA8((VariantGetUnsafe("Missing", hosted_hostedProtocol_stage[
                  hosted_hostedProtocol_w_1108
                ])))
              [] OTHER
                -> (LET (*
                  @type: ((e) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA9(hosted_hostedProtocol___1089) ==
                  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1108]
                IN
                __QUINT_LAMBDA9({}))
      ]
    /\ hosted_hostedProtocol_signed' := hosted_hostedProtocol_signed + 1
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_readBack(hosted_hostedProtocol_w_1191) ==
  (CASE VariantTag(hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1191])
        = "Created"
        -> LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA10(hosted_hostedProtocol___1120) == TRUE
        IN
        __QUINT_LAMBDA10((VariantGetUnsafe("Created", hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1191
        ])))
      [] OTHER
        -> (LET (*
          @type: ((f) => Bool);
        *)
        __QUINT_LAMBDA11(hosted_hostedProtocol___1123) == FALSE
        IN
        __QUINT_LAMBDA11({})))
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1191] =
            CASE VariantTag(hosted_hostedProtocol_stage[
                hosted_hostedProtocol_w_1191
              ])
                = "Created"
                -> LET (*
                  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA12(hosted_hostedProtocol_row_1153) ==
                  IF hosted_hostedProtocol_row_1153["slot"]
                    \in DOMAIN hosted_hostedProtocol_archive
                  THEN hosted_hostedProtocol_Retained([row |->
                      hosted_hostedProtocol_row_1153,
                    object |->
                      hosted_hostedProtocol_archive[
                        hosted_hostedProtocol_row_1153["slot"]
                      ]])
                  ELSE hosted_hostedProtocol_Idle
                IN
                __QUINT_LAMBDA12((VariantGetUnsafe("Created", hosted_hostedProtocol_stage[
                  hosted_hostedProtocol_w_1191
                ])))
              [] OTHER
                -> (LET (*
                  @type: ((g) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA13(hosted_hostedProtocol___1156) ==
                  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1191]
                IN
                __QUINT_LAMBDA13({}))
      ]
    /\ hosted_hostedProtocol_reply'
      := (CASE VariantTag(hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1191
        ])
          = "Created"
          -> LET (*
            @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA14(hosted_hostedProtocol_row_1177) ==
            IF hosted_hostedProtocol_row_1177["slot"]
              \in DOMAIN hosted_hostedProtocol_archive
            THEN hosted_hostedProtocol_Quiet
            ELSE hosted_hostedProtocol_Refused("missing-archive")
          IN
          __QUINT_LAMBDA14((VariantGetUnsafe("Created", hosted_hostedProtocol_stage[
            hosted_hostedProtocol_w_1191
          ])))
        [] OTHER
          -> (LET (*
            @type: ((h) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA15(hosted_hostedProtocol___1180) ==
            hosted_hostedProtocol_Quiet
          IN
          __QUINT_LAMBDA15({})))
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_confirm(hosted_hostedProtocol_w_1357) ==
  LET (*
    @type: (() => Str);
  *)
  hosted_hostedProtocol_code ==
    hosted_hostedProtocol_confirmRefusal(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1357])
  IN
  hosted_hostedProtocol_code /= "not-retained"
    /\ hosted_hostedProtocol_evidence'
      := (CASE VariantTag(hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1357
        ])
          = "Retained"
          -> LET (*
            @type: (({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }) => Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA18(hosted_hostedProtocol_got_1319) ==
            IF hosted_hostedProtocol_code = ""
              /\ hosted_hostedProtocol_got_1319["row"]["slot"]
                = Len(hosted_hostedProtocol_evidence)
            THEN Append(hosted_hostedProtocol_evidence, hosted_hostedProtocol_got_1319[
              "object"
            ])
            ELSE hosted_hostedProtocol_evidence
          IN
          __QUINT_LAMBDA18((VariantGetUnsafe("Retained", hosted_hostedProtocol_stage[
            hosted_hostedProtocol_w_1357
          ])))
        [] OTHER
          -> (LET (*
            @type: ((j) => Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA19(hosted_hostedProtocol___1322) ==
            hosted_hostedProtocol_evidence
          IN
          __QUINT_LAMBDA19({})))
    /\ hosted_hostedProtocol_reply'
      := (IF hosted_hostedProtocol_code = ""
      THEN hosted_hostedProtocol_Quiet
      ELSE hosted_hostedProtocol_Refused((hosted_hostedProtocol_code)))
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1357] = hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_rows' := hosted_hostedProtocol_rows
    /\ hosted_hostedProtocol_frozen' := hosted_hostedProtocol_frozen
    /\ hosted_hostedProtocol_ended' := hosted_hostedProtocol_ended
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_tick ==
  hosted_hostedProtocol_now < hosted_hostedProtocol_HORIZON
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now + 1
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_crash(hosted_hostedProtocol_w_1383) ==
  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1383]
      /= hosted_hostedProtocol_Idle
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1383] = hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: (((Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Int, None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }))) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
*)
hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_667, hosted_hostedProtocol_count_667,
hosted_hostedProtocol_expected_667) ==
  LET (*
    @type: (() => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
  *)
  hosted_hostedProtocol_read ==
    (LET (*
      @type: ((Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })), Int) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
    *)
    __QUINT_LAMBDA33(hosted_hostedProtocol_sofar_617, hosted_hostedProtocol_i_617) ==
      CASE VariantTag(hosted_hostedProtocol_sofar_617) = "Failed"
          -> LET (*
            @type: ((Str) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA29(hosted_hostedProtocol_code_612) ==
            hosted_hostedProtocol_Failed(hosted_hostedProtocol_code_612)
          IN
          __QUINT_LAMBDA29((VariantGetUnsafe("Failed", hosted_hostedProtocol_sofar_617)))
        [] VariantTag(hosted_hostedProtocol_sofar_617) = "Whole"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA32(hosted_hostedProtocol_board_615) ==
            IF ~(hosted_hostedProtocol_i_617
              \in DOMAIN hosted_hostedProtocol_store_667)
            THEN hosted_hostedProtocol_Failed("invalid-archive-row")
            ELSE CASE VariantTag(hosted_hostedProtocol_expected_667) = "Some"
                -> LET (*
                  @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
                *)
                __QUINT_LAMBDA30(hosted_hostedProtocol_e_604) ==
                  IF hosted_hostedProtocol_store_667[
                    hosted_hostedProtocol_i_617
                  ]
                    /= hosted_hostedProtocol_e_604[
                      (hosted_hostedProtocol_i_617 + 1)
                    ]
                  THEN hosted_hostedProtocol_Failed("archive-mismatch")
                  ELSE hosted_hostedProtocol_Whole((Append(hosted_hostedProtocol_board_615,
                  hosted_hostedProtocol_store_667[hosted_hostedProtocol_i_617])))
                IN
                __QUINT_LAMBDA30((VariantGetUnsafe("Some", hosted_hostedProtocol_expected_667)))
              [] VariantTag(hosted_hostedProtocol_expected_667) = "None"
                -> LET (*
                  @type: (({ tag: Str }) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
                *)
                __QUINT_LAMBDA31(hosted_hostedProtocol___607) ==
                  hosted_hostedProtocol_Whole((Append(hosted_hostedProtocol_board_615,
                  hosted_hostedProtocol_store_667[hosted_hostedProtocol_i_617])))
                IN
                __QUINT_LAMBDA31((VariantGetUnsafe("None", hosted_hostedProtocol_expected_667)))
          IN
          __QUINT_LAMBDA32((VariantGetUnsafe("Whole", hosted_hostedProtocol_sofar_617)))
    IN
    ApaFoldSeqLeft(__QUINT_LAMBDA33, (hosted_hostedProtocol_Whole(<<>>)), ((LET (*
      @type: ((Int) => Int);
    *)
    __QUINT_LAMBDA28(__quint_var7) == (0 + __quint_var7) - 1
    IN
    MkSeq((hosted_hostedProtocol_count_667 - 0), __QUINT_LAMBDA28)))))
  IN
  CASE VariantTag((hosted_hostedProtocol_read)) = "Failed"
      -> LET (*
        @type: ((Str) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
      *)
      __QUINT_LAMBDA34(hosted_hostedProtocol_code_661) ==
        hosted_hostedProtocol_Failed(hosted_hostedProtocol_code_661)
      IN
      __QUINT_LAMBDA34((VariantGetUnsafe("Failed", (hosted_hostedProtocol_read))))
    [] VariantTag((hosted_hostedProtocol_read)) = "Whole"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
      *)
      __QUINT_LAMBDA36(hosted_hostedProtocol_board_664) ==
        IF hosted_hostedProtocol_count_667
          \in DOMAIN hosted_hostedProtocol_store_667
        THEN hosted_hostedProtocol_Failed("stale-primary")
        ELSE LET (*
          @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
        *)
        hosted_hostedProtocol_checked ==
          hosted_hostedProtocol_replay(((LET (*
            @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
          *)
          __QUINT_LAMBDA35(hosted_hostedProtocol_l_638, hosted_hostedProtocol_t_638) ==
            Append(hosted_hostedProtocol_l_638, hosted_hostedProtocol_t_638[
              "row"
            ])
          IN
          ApaFoldSeqLeft(__QUINT_LAMBDA35, <<>>, hosted_hostedProtocol_board_664))),
          (hosted_hostedProtocol_VOTERS), (hosted_hostedProtocol_START), (hosted_hostedProtocol_STOP))
        IN
        IF (hosted_hostedProtocol_checked)["error"] /= ""
        THEN hosted_hostedProtocol_Failed((hosted_hostedProtocol_checked)[
          "error"
        ])
        ELSE hosted_hostedProtocol_Whole(hosted_hostedProtocol_board_664)
      IN
      __QUINT_LAMBDA36((VariantGetUnsafe("Whole", (hosted_hostedProtocol_read))))

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Str);
*)
hosted_hostedProtocol_localCode(hosted_hostedProtocol_held_2205, hosted_hostedProtocol_isFrozen_2205,
hosted_hostedProtocol_isEnded_2205, hosted_hostedProtocol_time_2205, hosted_hostedProtocol_p_2205) ==
  LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  hosted_hostedProtocol_first ==
    hosted_hostedProtocol_precheck((hosted_hostedProtocol_RULES), hosted_hostedProtocol_held_2205,
    hosted_hostedProtocol_p_2205)
  IN
  CASE VariantTag((IF hosted_hostedProtocol_first = hosted_hostedProtocol_Verify
    THEN hosted_hostedProtocol_transact((hosted_hostedProtocol_RULES), hosted_hostedProtocol_held_2205,
    hosted_hostedProtocol_isFrozen_2205, hosted_hostedProtocol_isEnded_2205, hosted_hostedProtocol_time_2205,
    hosted_hostedProtocol_p_2205)
    ELSE hosted_hostedProtocol_first))
      = "Refuse"
      -> LET (*
        @type: ((Str) => Str);
      *)
      __QUINT_LAMBDA45(hosted_hostedProtocol_code_2199) ==
        IF hosted_hostedProtocol_code_2199 = "invalid-clock-or-size"
        THEN "clock-or-size"
        ELSE hosted_hostedProtocol_code_2199
      IN
      __QUINT_LAMBDA45((VariantGetUnsafe("Refuse", (IF hosted_hostedProtocol_first
        = hosted_hostedProtocol_Verify
      THEN hosted_hostedProtocol_transact((hosted_hostedProtocol_RULES), hosted_hostedProtocol_held_2205,
      hosted_hostedProtocol_isFrozen_2205, hosted_hostedProtocol_isEnded_2205, hosted_hostedProtocol_time_2205,
      hosted_hostedProtocol_p_2205)
      ELSE hosted_hostedProtocol_first))))
    [] OTHER
      -> (LET (*
        @type: ((o) => Str);
      *)
      __QUINT_LAMBDA46(hosted_hostedProtocol___2202) == ""
      IN
      __QUINT_LAMBDA46({}))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_clockBack ==
  hosted_hostedProtocol_now > 0
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now - 1
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage

(*
  @type: ((Int, Int) => Bool);
*)
hosted_hostedProtocol_primaryRollback(hosted_hostedProtocol_keep_1605, hosted_hostedProtocol_kept_1605) ==
  hosted_hostedProtocol_keep_1605 < Len(hosted_hostedProtocol_rows)
    /\ hosted_hostedProtocol_kept_1605 <= hosted_hostedProtocol_keep_1605
    /\ hosted_hostedProtocol_kept_1605 <= Len(hosted_hostedProtocol_evidence)
    /\ hosted_hostedProtocol_rows'
      := SubSeq(hosted_hostedProtocol_rows, (0 + 1), hosted_hostedProtocol_keep_1605)
    /\ hosted_hostedProtocol_evidence'
      := SubSeq(hosted_hostedProtocol_evidence, (0 + 1), hosted_hostedProtocol_kept_1605)
    /\ hosted_hostedProtocol_frozen' := FALSE
    /\ hosted_hostedProtocol_ended' := FALSE
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_w_1592 \in hosted_hostedProtocol_WORKERS |->
          hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Int) => Bool);
*)
hosted_hostedProtocol_archiveLoss(hosted_hostedProtocol_slot_1642) ==
  hosted_hostedProtocol_slot_1642 \in DOMAIN hosted_hostedProtocol_archive
    /\ hosted_hostedProtocol_archive'
      := [
        hosted_hostedProtocol_k_1623 \in
          DOMAIN hosted_hostedProtocol_archive
            \ {hosted_hostedProtocol_slot_1642} |->
          hosted_hostedProtocol_archive[hosted_hostedProtocol_k_1623]
      ]
    /\ hosted_hostedProtocol_signed' := hosted_hostedProtocol_signed
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_submitAny ==
  \E hosted_hostedProtocol_p \in hosted_hostedProtocol_PACKETS:
    hosted_hostedProtocol_submit(hosted_hostedProtocol_p)

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_lookupAny ==
  \E hosted_hostedProtocol_v \in hosted_hostedProtocol_SIGNERS:
    hosted_hostedProtocol_lookup(hosted_hostedProtocol_v)

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_verifierAccepts ==
  (hosted_hostedProtocol_replay(hosted_hostedProtocol_rows, (hosted_hostedProtocol_VOTERS),
    (hosted_hostedProtocol_START), (hosted_hostedProtocol_STOP)))[
      "error"
    ]
      = ""
    /\ (hosted_hostedProtocol_replay((hosted_hostedProtocol_acknowledged), (hosted_hostedProtocol_VOTERS),
    (hosted_hostedProtocol_START), (hosted_hostedProtocol_STOP)))[
      "error"
    ]
      = ""

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_reservesWhatLocalAdmits ==
  \A hosted_hostedProtocol_p_1886 \in hosted_hostedProtocol_PACKETS:
    LET (*
      @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
    *)
    hosted_hostedProtocol_first ==
      hosted_hostedProtocol_precheck((hosted_hostedProtocol_RULES), hosted_hostedProtocol_rows,
      hosted_hostedProtocol_p_1886)
    IN
    LET (*
      @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
    *)
    hosted_hostedProtocol_local ==
      IF hosted_hostedProtocol_first = hosted_hostedProtocol_Verify
      THEN hosted_hostedProtocol_transact((hosted_hostedProtocol_RULES), hosted_hostedProtocol_rows,
      hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
      hosted_hostedProtocol_p_1886)
      ELSE hosted_hostedProtocol_first
    IN
    (hosted_hostedProtocol_submitted(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
    hosted_hostedProtocol_p_1886))[
      "rows"
    ]
      = hosted_hostedProtocol_rowsAfter(hosted_hostedProtocol_rows, (hosted_hostedProtocol_local))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_receiptsVerify ==
  \A hosted_hostedProtocol_t_2034 \in hosted_hostedProtocol_released:
    hosted_hostedProtocol_receiptStatus((hosted_hostedProtocol_acknowledged), (hosted_hostedProtocol_replay((hosted_hostedProtocol_acknowledged),
    (hosted_hostedProtocol_VOTERS), (hosted_hostedProtocol_START), (hosted_hostedProtocol_STOP))),
    hosted_hostedProtocol_t_2034["row"])
      \in { "counted", "superseded" }

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_freeze ==
  LET (*
    @type: (() => Bool);
  *)
  hosted_hostedProtocol_settled ==
    hosted_hostedProtocol_now >= hosted_hostedProtocol_STOP
      /\ Len(hosted_hostedProtocol_evidence) = Len(hosted_hostedProtocol_rows)
  IN
  LET (*
    @type: (() => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
  *)
  hosted_hostedProtocol_built ==
    hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_archive, (Len(hosted_hostedProtocol_rows)),
    (hosted_hostedProtocol_Some(hosted_hostedProtocol_evidence)))
  IN
  hosted_hostedProtocol_frozen'
      := (hosted_hostedProtocol_frozen \/ hosted_hostedProtocol_settled)
    /\ hosted_hostedProtocol_ended'
      := (hosted_hostedProtocol_ended
        \/ hosted_hostedProtocol_now >= hosted_hostedProtocol_STOP)
    /\ hosted_hostedProtocol_deadlineSeen'
      := (hosted_hostedProtocol_deadlineSeen
        \/ hosted_hostedProtocol_now >= hosted_hostedProtocol_STOP)
    /\ hosted_hostedProtocol_reservedLate' := hosted_hostedProtocol_reservedLate
    /\ hosted_hostedProtocol_reply'
      := (IF hosted_hostedProtocol_now < hosted_hostedProtocol_STOP
      THEN hosted_hostedProtocol_Refused("still-open")
      ELSE IF ~hosted_hostedProtocol_settled
      THEN hosted_hostedProtocol_Refused("archive-pending")
      ELSE CASE VariantTag((hosted_hostedProtocol_built)) = "Failed"
          -> LET (*
            @type: ((Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA37(hosted_hostedProtocol_code_1459) ==
            hosted_hostedProtocol_Refused(hosted_hostedProtocol_code_1459)
          IN
          __QUINT_LAMBDA37((VariantGetUnsafe("Failed", (hosted_hostedProtocol_built))))
        [] VariantTag((hosted_hostedProtocol_built)) = "Whole"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA38(hosted_hostedProtocol_board_1462) ==
            hosted_hostedProtocol_Exported(hosted_hostedProtocol_board_1462)
          IN
          __QUINT_LAMBDA38((VariantGetUnsafe("Whole", (hosted_hostedProtocol_built)))))
    /\ hosted_hostedProtocol_checkpoint'
      := (IF hosted_hostedProtocol_settled
        /\ hosted_hostedProtocol_checkpoint = hosted_hostedProtocol_None
      THEN CASE VariantTag((hosted_hostedProtocol_built)) = "Failed"
          -> LET (*
            @type: ((Str) => None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA39(hosted_hostedProtocol___1479) ==
            hosted_hostedProtocol_None
          IN
          __QUINT_LAMBDA39((VariantGetUnsafe("Failed", (hosted_hostedProtocol_built))))
        [] VariantTag((hosted_hostedProtocol_built)) = "Whole"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA40(hosted_hostedProtocol_board_1482) ==
            hosted_hostedProtocol_Some(hosted_hostedProtocol_board_1482)
          IN
          __QUINT_LAMBDA40((VariantGetUnsafe("Whole", (hosted_hostedProtocol_built))))
      ELSE hosted_hostedProtocol_checkpoint)
    /\ hosted_hostedProtocol_released' := hosted_hostedProtocol_released
    /\ hosted_hostedProtocol_rows' := hosted_hostedProtocol_rows
    /\ hosted_hostedProtocol_evidence' := hosted_hostedProtocol_evidence
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: (((Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_store_699, hosted_hostedProtocol_summary_699) ==
  CASE VariantTag((hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_699,
    (Len(hosted_hostedProtocol_summary_699)), (hosted_hostedProtocol_None))))
      = "Failed"
      -> LET (*
        @type: ((Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
      *)
      __QUINT_LAMBDA41(hosted_hostedProtocol_code_694) ==
        hosted_hostedProtocol_Refused(hosted_hostedProtocol_code_694)
      IN
      __QUINT_LAMBDA41((VariantGetUnsafe("Failed", (hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_699,
      (Len(hosted_hostedProtocol_summary_699)), (hosted_hostedProtocol_None))))))
    [] VariantTag((hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_699,
    (Len(hosted_hostedProtocol_summary_699)), (hosted_hostedProtocol_None))))
      = "Whole"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
      *)
      __QUINT_LAMBDA42(hosted_hostedProtocol_board_697) ==
        IF hosted_hostedProtocol_board_697 = hosted_hostedProtocol_summary_699
        THEN hosted_hostedProtocol_Recovered(hosted_hostedProtocol_board_697)
        ELSE hosted_hostedProtocol_Refused("recovery-mismatch")
      IN
      __QUINT_LAMBDA42((VariantGetUnsafe("Whole", (hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_699,
      (Len(hosted_hostedProtocol_summary_699)), (hosted_hostedProtocol_None))))))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_workerAny ==
  \E hosted_hostedProtocol_w \in hosted_hostedProtocol_WORKERS:
    \E hosted_hostedProtocol_heard \in { TRUE, FALSE }:
      hosted_hostedProtocol_fetch(hosted_hostedProtocol_w)
        \/ hosted_hostedProtocol_probe(hosted_hostedProtocol_w)
        \/ hosted_hostedProtocol_write(hosted_hostedProtocol_w, hosted_hostedProtocol_heard)
        \/ hosted_hostedProtocol_readBack(hosted_hostedProtocol_w)
        \/ hosted_hostedProtocol_confirm(hosted_hostedProtocol_w)
        \/ hosted_hostedProtocol_crash(hosted_hostedProtocol_w)

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_recover ==
  hosted_hostedProtocol_checkpoint /= hosted_hostedProtocol_None
    /\ hosted_hostedProtocol_reply'
      := (CASE VariantTag(hosted_hostedProtocol_checkpoint) = "Some"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA43(hosted_hostedProtocol_summary_1518) ==
            hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_archive, hosted_hostedProtocol_summary_1518)
          IN
          __QUINT_LAMBDA43((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
        [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
          -> LET (*
            @type: (({ tag: Str }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA44(hosted_hostedProtocol___1521) ==
            hosted_hostedProtocol_Quiet
          IN
          __QUINT_LAMBDA44((VariantGetUnsafe("None", hosted_hostedProtocol_checkpoint))))
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_recoveryReproducesTheBoard ==
  CASE VariantTag(hosted_hostedProtocol_checkpoint) = "Some"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Bool);
      *)
      __QUINT_LAMBDA51(hosted_hostedProtocol_summary_2065) ==
        hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_archive, hosted_hostedProtocol_summary_2065)
          = hosted_hostedProtocol_Recovered(hosted_hostedProtocol_summary_2065)
      IN
      __QUINT_LAMBDA51((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
    [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA52(hosted_hostedProtocol___2068) == TRUE
      IN
      __QUINT_LAMBDA52((VariantGetUnsafe("None", hosted_hostedProtocol_checkpoint)))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_recoveryNeverInvents ==
  CASE VariantTag(hosted_hostedProtocol_checkpoint) = "Some"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Bool);
      *)
      __QUINT_LAMBDA55(hosted_hostedProtocol_summary_2095) ==
        LET (*
          @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
        *)
        hosted_hostedProtocol_outcome ==
          hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_archive, hosted_hostedProtocol_summary_2095)
        IN
        hosted_hostedProtocol_outcome
            = hosted_hostedProtocol_Recovered(hosted_hostedProtocol_summary_2095)
          \/ (CASE VariantTag((hosted_hostedProtocol_outcome)) = "Refused"
              -> LET (*
                @type: ((Str) => Bool);
              *)
              __QUINT_LAMBDA53(hosted_hostedProtocol___2085) == TRUE
              IN
              __QUINT_LAMBDA53((VariantGetUnsafe("Refused", (hosted_hostedProtocol_outcome))))
            [] OTHER
              -> (LET (*
                @type: ((q) => Bool);
              *)
              __QUINT_LAMBDA54(hosted_hostedProtocol___2088) == FALSE
              IN
              __QUINT_LAMBDA54({})))
      IN
      __QUINT_LAMBDA55((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
    [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA56(hosted_hostedProtocol___2098) == TRUE
      IN
      __QUINT_LAMBDA56((VariantGetUnsafe("None", hosted_hostedProtocol_checkpoint)))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_step ==
  hosted_hostedProtocol_submitAny
    \/ hosted_hostedProtocol_lookupAny
    \/ hosted_hostedProtocol_workerAny
    \/ hosted_hostedProtocol_tick
    \/ hosted_hostedProtocol_freeze
    \/ hosted_hostedProtocol_recover

(*
  @type: (() => Bool);
*)
q_inv ==
  (((((((((((((hosted_hostedProtocol_slotsContiguous
                              /\ hosted_hostedProtocol_revisionsInOrder)
                            /\ hosted_hostedProtocol_insideTheWindow)
                          /\ hosted_hostedProtocol_verifierAccepts)
                        /\ hosted_hostedProtocol_reservesWhatLocalAdmits)
                      /\ hosted_hostedProtocol_nothingAfterTheDeadline)
                    /\ hosted_hostedProtocol_evidenceIsArchived)
                  /\ hosted_hostedProtocol_archiveHoldsReservedRows)
                /\ hosted_hostedProtocol_releasedIsRetained)
              /\ hosted_hostedProtocol_pendingIsNotAccepted)
            /\ hosted_hostedProtocol_oneReceiptPerSlot)
          /\ hosted_hostedProtocol_receiptsVerify)
        /\ hosted_hostedProtocol_frozenBoardIsComplete)
      /\ hosted_hostedProtocol_recoveryReproducesTheBoard)

(*
  @type: (() => Bool);
*)
q_step == hosted_hostedProtocol_step

================================================================================
