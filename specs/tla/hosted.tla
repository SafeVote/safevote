-------------------------------- MODULE hosted --------------------------------

EXTENDS Integers, Sequences, FiniteSets, TLC, Apalache, Variants

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: ((Int, Int, Str, Int, Str) => { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
*)
row(s_2539, t_2539, v_2539, r_2539, b_2539) ==
  [slot |-> s_2539,
    time |-> t_2539,
    voter |-> v_2539,
    revision |-> r_2539,
    ballot |-> b_2539]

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
    @type: Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str });
  *)
  hosted_hostedProtocol_reply

(*
  @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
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

VARIABLE
  (*
    @type: None({ tag: Str }) | Some({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
  *)
  hosted_hostedProtocol_checking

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
  @type: ((Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_Refused(hosted_hostedProtocol___RefusedParam_104) ==
  Variant("Refused", hosted_hostedProtocol___RefusedParam_104)

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } })) => Str);
*)
hosted_hostedProtocol_confirmRefusal(hosted_hostedProtocol_held_1420, hosted_hostedProtocol_kept_1420,
hosted_hostedProtocol_s_1420) ==
  CASE VariantTag(hosted_hostedProtocol_s_1420) = "Retained"
      -> LET (*
        @type: (({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }) => Str);
      *)
      __QUINT_LAMBDA16(hosted_hostedProtocol_got_1415) ==
        IF hosted_hostedProtocol_got_1415["object"]["row"]
          /= hosted_hostedProtocol_got_1415["row"]
        THEN "archive-conflict"
        ELSE IF hosted_hostedProtocol_got_1415["row"]["slot"]
            >= Len(hosted_hostedProtocol_held_1420)
          \/ hosted_hostedProtocol_got_1415["row"]["slot"]
            > Len(hosted_hostedProtocol_kept_1420)
        THEN "out-of-order"
        ELSE IF hosted_hostedProtocol_got_1415["object"]["row"]
          /= hosted_hostedProtocol_held_1420[
            (hosted_hostedProtocol_got_1415["row"]["slot"] + 1)
          ]
        THEN "archive-mismatch"
        ELSE IF hosted_hostedProtocol_got_1415["row"]["slot"]
            < Len(hosted_hostedProtocol_kept_1420)
          /\ hosted_hostedProtocol_kept_1420[
            (hosted_hostedProtocol_got_1415["row"]["slot"] + 1)
          ]
            /= hosted_hostedProtocol_got_1415["object"]
        THEN "conflicting-archive"
        ELSE ""
      IN
      __QUINT_LAMBDA16((VariantGetUnsafe("Retained", hosted_hostedProtocol_s_1420)))
    [] OTHER
      -> (LET (*
        @type: ((i) => Str);
      *)
      __QUINT_LAMBDA17(hosted_hostedProtocol___1418) == "not-retained"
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
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
hosted_hostedProtocol_BadProof == Variant("BadProof", [tag |-> "UNIT"])

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str, Int) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
hosted_hostedProtocol_stored(hosted_hostedProtocol_rows_4022, hosted_hostedProtocol_voter_4022,
hosted_hostedProtocol_revision_4022) ==
  (LET (*
    @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  __QUINT_LAMBDA22(__quint_var3, __QUINT_LAMBDA21) ==
    IF LET (*
      @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
    *)
    __QUINT_LAMBDA20(hosted_hostedProtocol_c_4020) ==
      hosted_hostedProtocol_c_4020["voter"] = hosted_hostedProtocol_voter_4022
        /\ hosted_hostedProtocol_c_4020["revision"]
          = hosted_hostedProtocol_revision_4022
    IN
    __QUINT_LAMBDA20(__QUINT_LAMBDA21)
    THEN Append(__quint_var3, __QUINT_LAMBDA21)
    ELSE __quint_var3
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA22, <<>>, hosted_hostedProtocol_rows_4022))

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
hosted_hostedProtocol_Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_Accepted(hosted_hostedProtocol___AcceptedParam_98) ==
  Variant("Accepted", hosted_hostedProtocol___AcceptedParam_98)

(*
  @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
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
hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_rows_4052, hosted_hostedProtocol_voter_4052) ==
  (LET (*
    @type: ((Int, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Int);
  *)
  __QUINT_LAMBDA23(hosted_hostedProtocol_m_4050, hosted_hostedProtocol_c_4050) ==
    IF hosted_hostedProtocol_c_4050["voter"] = hosted_hostedProtocol_voter_4052
      /\ hosted_hostedProtocol_c_4050["revision"] > hosted_hostedProtocol_m_4050
    THEN hosted_hostedProtocol_c_4050["revision"]
    ELSE hosted_hostedProtocol_m_4050
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA23, 0, hosted_hostedProtocol_rows_4052))

(*
  @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_Verifying == Variant("Verifying", [tag |-> "UNIT"])

(*
  @type: ((Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str })) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
*)
hosted_hostedProtocol_tickets(hosted_hostedProtocol_o_745) ==
  CASE VariantTag(hosted_hostedProtocol_o_745) = "Accepted"
      -> LET (*
        @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
      *)
      __QUINT_LAMBDA24(hosted_hostedProtocol_t_737) ==
        {hosted_hostedProtocol_t_737}
      IN
      __QUINT_LAMBDA24((VariantGetUnsafe("Accepted", hosted_hostedProtocol_o_745)))
    [] VariantTag(hosted_hostedProtocol_o_745) = "Latest"
      -> LET (*
        @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
      *)
      __QUINT_LAMBDA25(hosted_hostedProtocol_t_740) ==
        {hosted_hostedProtocol_t_740}
      IN
      __QUINT_LAMBDA25((VariantGetUnsafe("Latest", hosted_hostedProtocol_o_745)))
    [] OTHER
      -> (LET (*
        @type: ((l) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
      *)
      __QUINT_LAMBDA26(hosted_hostedProtocol___743) == {}
      IN
      __QUINT_LAMBDA26({}))

(*
  @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_NoReturn == Variant("NoReturn", [tag |-> "UNIT"])

(*
  @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_Latest(hosted_hostedProtocol___LatestParam_110) ==
  Variant("Latest", hosted_hostedProtocol___LatestParam_110)

(*
  @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
*)
hosted_hostedProtocol_Whole(hosted_hostedProtocol___WholeParam_137) ==
  Variant("Whole", hosted_hostedProtocol___WholeParam_137)

(*
  @type: ((Str) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
*)
hosted_hostedProtocol_Failed(hosted_hostedProtocol___FailedParam_143) ==
  Variant("Failed", hosted_hostedProtocol___FailedParam_143)

(*
  @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
hosted_hostedProtocol_emptyBoard ==
  [error |-> "", count |-> 0, lastTime |-> 0, effective |-> SetAsFun({})]

(*
  @type: (((Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Str) => Int);
*)
hosted_hostedProtocol_nextRevision(hosted_hostedProtocol_effective_3691, hosted_hostedProtocol_voter_3691) ==
  IF hosted_hostedProtocol_voter_3691
    \in DOMAIN hosted_hostedProtocol_effective_3691
  THEN hosted_hostedProtocol_effective_3691[hosted_hostedProtocol_voter_3691][
    "revision"
  ]
    + 1
  ELSE 1

(*
  @type: ((m) => None({ tag: Str }) | Some(m));
*)
hosted_hostedProtocol_Some(hosted_hostedProtocol___SomeParam_3639) ==
  Variant("Some", hosted_hostedProtocol___SomeParam_3639)

(*
  @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_Exported(hosted_hostedProtocol___ExportedParam_120) ==
  Variant("Exported", hosted_hostedProtocol___ExportedParam_120)

(*
  @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_Recovered(hosted_hostedProtocol___RecoveredParam_126) ==
  Variant("Recovered", hosted_hostedProtocol___RecoveredParam_126)

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
Unsigned == Variant("Unsigned", [tag |-> "UNIT"])

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
BadProof == Variant("BadProof", [tag |-> "UNIT"])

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
  @type: ((Str) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Refuse(hosted_hostedProtocol___RefuseParam_3996) ==
  Variant("Refuse", hosted_hostedProtocol___RefuseParam_3996)

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Again(hosted_hostedProtocol___AgainParam_3990) ==
  Variant("Again", hosted_hostedProtocol___AgainParam_3990)

(*
  @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Verify == Variant("Verify", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Admit(hosted_hostedProtocol___AdmitParam_3984) ==
  Variant("Admit", hosted_hostedProtocol___AdmitParam_3984)

(*
  @type: (() => None({ tag: Str }) | Some(n));
*)
None == Variant("None", [tag |-> "UNIT"])

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str })) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
hosted_hostedProtocol_rowsAfter(hosted_hostedProtocol_rows_4373, hosted_hostedProtocol_v_4373) ==
  CASE VariantTag(hosted_hostedProtocol_v_4373) = "Admit"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA62(hosted_hostedProtocol_c_4368) ==
        Append(hosted_hostedProtocol_rows_4373, hosted_hostedProtocol_c_4368)
      IN
      __QUINT_LAMBDA62((VariantGetUnsafe("Admit", hosted_hostedProtocol_v_4373)))
    [] OTHER
      -> (LET (*
        @type: ((r) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA63(hosted_hostedProtocol___4371) ==
        hosted_hostedProtocol_rows_4373
      IN
      __QUINT_LAMBDA63({}))

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_sameTracker(hosted_hostedProtocol_a_3854, hosted_hostedProtocol_b_3854) ==
  (hosted_hostedProtocol_a_3854["voter"] = hosted_hostedProtocol_b_3854["voter"]
      /\ hosted_hostedProtocol_a_3854["revision"]
        = hosted_hostedProtocol_b_3854["revision"])
    /\ hosted_hostedProtocol_a_3854["ballot"]
      = hosted_hostedProtocol_b_3854["ballot"]

(*
  @type: ((Str, Int, Str) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
sound(v_2515, r_2515, b_2515) ==
  [voter |-> v_2515, revision |-> r_2515, ballot |-> b_2515, flaw |-> Sound]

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
        hosted_hostedProtocol_w_807 \in hosted_hostedProtocol_WORKERS |->
          hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_now = 0
    /\ hosted_hostedProtocol_checking = hosted_hostedProtocol_None
    /\ hosted_hostedProtocol_reply = hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_released = {}
    /\ hosted_hostedProtocol_checkpoint = hosted_hostedProtocol_None
    /\ hosted_hostedProtocol_deadlineSeen = FALSE
    /\ hosted_hostedProtocol_reservedLate = FALSE

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_inspected(hosted_hostedProtocol_held_448, hosted_hostedProtocol_kept_448,
hosted_hostedProtocol_isFrozen_448, hosted_hostedProtocol_isEnded_448, hosted_hostedProtocol_time_448,
hosted_hostedProtocol_p_448) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_old ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_held_448, hosted_hostedProtocol_p_448[
      "voter"
    ], hosted_hostedProtocol_p_448["revision"])
  IN
  LET (*
    @type: (() => Int);
  *)
  hosted_hostedProtocol_n == Len(hosted_hostedProtocol_held_448)
  IN
  IF hosted_hostedProtocol_p_448["flaw"] = hosted_hostedProtocol_Unsigned
  THEN hosted_hostedProtocol_Refused("invalid-voter-signature")
  ELSE IF ~(hosted_hostedProtocol_p_448["voter"]
    \in hosted_hostedProtocol_VOTERS)
  THEN hosted_hostedProtocol_Refused("unknown-key")
  ELSE IF Len((hosted_hostedProtocol_old)) > 0
  THEN IF hosted_hostedProtocol_p_448["flaw"] /= hosted_hostedProtocol_Sound
    \/ (hosted_hostedProtocol_old)[(0 + 1)]["ballot"]
      /= hosted_hostedProtocol_p_448["ballot"]
  THEN hosted_hostedProtocol_Refused("revision-conflict")
  ELSE IF (hosted_hostedProtocol_old)[(0 + 1)]["slot"]
    < Len(hosted_hostedProtocol_kept_448)
  THEN hosted_hostedProtocol_Accepted(hosted_hostedProtocol_kept_448[
    ((hosted_hostedProtocol_old)[(0 + 1)]["slot"] + 1)
  ])
  ELSE hosted_hostedProtocol_Pending
  ELSE IF ((hosted_hostedProtocol_isFrozen_448
        \/ hosted_hostedProtocol_isEnded_448)
      \/ hosted_hostedProtocol_time_448 < hosted_hostedProtocol_START)
    \/ hosted_hostedProtocol_time_448 >= hosted_hostedProtocol_STOP
  THEN hosted_hostedProtocol_Refused("outside-window")
  ELSE IF hosted_hostedProtocol_n >= 4294967295
    \/ (hosted_hostedProtocol_n > 0
      /\ hosted_hostedProtocol_time_448
        < hosted_hostedProtocol_held_448[(hosted_hostedProtocol_n - 1 + 1)][
          "time"
        ])
  THEN hosted_hostedProtocol_Refused("invalid-clock-or-size")
  ELSE IF hosted_hostedProtocol_p_448["revision"]
    /= hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_held_448, hosted_hostedProtocol_p_448[
      "voter"
    ])
      + 1
  THEN hosted_hostedProtocol_Refused("revision-conflict")
  ELSE hosted_hostedProtocol_Verifying

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_reservationReadsClock(hosted_hostedProtocol_held_310, hosted_hostedProtocol_p_310) ==
  (hosted_hostedProtocol_p_310["flaw"] /= hosted_hostedProtocol_Unsigned
      /\ hosted_hostedProtocol_p_310["voter"] \in hosted_hostedProtocol_VOTERS)
    /\ Len((hosted_hostedProtocol_stored(hosted_hostedProtocol_held_310, hosted_hostedProtocol_p_310[
      "voter"
    ], hosted_hostedProtocol_p_310["revision"])))
      = 0

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_looked(hosted_hostedProtocol_held_572, hosted_hostedProtocol_kept_572,
hosted_hostedProtocol_v_572) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_newest ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_held_572, hosted_hostedProtocol_v_572,
    (hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_held_572, hosted_hostedProtocol_v_572)))
  IN
  IF ~(hosted_hostedProtocol_v_572 \in hosted_hostedProtocol_VOTERS)
  THEN hosted_hostedProtocol_Refused("unknown-key")
  ELSE IF Len((hosted_hostedProtocol_newest)) = 0
  THEN hosted_hostedProtocol_NoReturn
  ELSE IF (hosted_hostedProtocol_newest)[(0 + 1)]["slot"]
    >= Len(hosted_hostedProtocol_kept_572)
  THEN hosted_hostedProtocol_Pending
  ELSE hosted_hostedProtocol_Latest(hosted_hostedProtocol_kept_572[
    ((hosted_hostedProtocol_newest)[(0 + 1)]["slot"] + 1)
  ])

(*
  @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
hosted_hostedProtocol_admit(hosted_hostedProtocol_b_3799, hosted_hostedProtocol_c_3799,
hosted_hostedProtocol_roll_3799, hosted_hostedProtocol_start_3799, hosted_hostedProtocol_stop_3799) ==
  IF hosted_hostedProtocol_b_3799["error"] /= ""
  THEN hosted_hostedProtocol_b_3799
  ELSE IF ~(hosted_hostedProtocol_start_3799
      <= hosted_hostedProtocol_c_3799["time"]
    /\ hosted_hostedProtocol_c_3799["time"] < hosted_hostedProtocol_stop_3799)
  THEN [ hosted_hostedProtocol_b_3799 EXCEPT !["error"] = "invalid-receipt" ]
  ELSE IF ~(hosted_hostedProtocol_c_3799["slot"]
      = hosted_hostedProtocol_b_3799["count"]
    /\ hosted_hostedProtocol_b_3799["lastTime"]
      <= hosted_hostedProtocol_c_3799["time"])
  THEN [ hosted_hostedProtocol_b_3799 EXCEPT !["error"] = "invalid-order" ]
  ELSE IF ~(hosted_hostedProtocol_c_3799["voter"]
    \in hosted_hostedProtocol_roll_3799)
  THEN [ hosted_hostedProtocol_b_3799 EXCEPT !["error"] = "invalid-admission" ]
  ELSE IF hosted_hostedProtocol_c_3799["revision"]
    /= hosted_hostedProtocol_nextRevision(hosted_hostedProtocol_b_3799[
      "effective"
    ], hosted_hostedProtocol_c_3799["voter"])
  THEN [ hosted_hostedProtocol_b_3799 EXCEPT !["error"] = "revision-conflict" ]
  ELSE [error |-> "",
    count |-> hosted_hostedProtocol_b_3799["count"] + 1,
    lastTime |-> hosted_hostedProtocol_c_3799["time"],
    effective |->
      LET (*
        @type: (() => (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __quint_var4 == hosted_hostedProtocol_b_3799["effective"]
      IN
      LET (*@type: (() => Set(Str)); *) __quint_var5 == DOMAIN __quint_var4 IN
      [
        __quint_var6 \in
          {hosted_hostedProtocol_c_3799["voter"]} \union __quint_var5 |->
          IF __quint_var6 = hosted_hostedProtocol_c_3799["voter"]
          THEN hosted_hostedProtocol_c_3799
          ELSE (__quint_var4)[__quint_var6]
      ]]

(*
  @type: (() => Set(Str));
*)
hosted_hostedProtocol_SIGNERS ==
  hosted_hostedProtocol_VOTERS \union hosted_hostedProtocol_STRANGERS

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_retried(hosted_hostedProtocol_old_4097, hosted_hostedProtocol_p_4097) ==
  IF hosted_hostedProtocol_p_4097["flaw"] = hosted_hostedProtocol_Sound
    /\ hosted_hostedProtocol_old_4097["ballot"]
      = hosted_hostedProtocol_p_4097["ballot"]
  THEN hosted_hostedProtocol_Again(hosted_hostedProtocol_old_4097)
  ELSE hosted_hostedProtocol_Refuse("revision-conflict")

(*
  @type: (() => { roll: Set(Str), start: Int, stop: Int });
*)
hosted_hostedProtocol_RULES ==
  [roll |-> hosted_hostedProtocol_VOTERS,
    start |-> hosted_hostedProtocol_START,
    stop |-> hosted_hostedProtocol_STOP]

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_fresh(hosted_hostedProtocol_rows_4116, hosted_hostedProtocol_p_4116) ==
  Len((hosted_hostedProtocol_stored(hosted_hostedProtocol_rows_4116, hosted_hostedProtocol_p_4116[
    "voter"
  ], hosted_hostedProtocol_p_4116["revision"])))
    = 0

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
      __QUINT_LAMBDA51(hosted_hostedProtocol_summary_2307) ==
        \A hosted_hostedProtocol_t_2302 \in hosted_hostedProtocol_released:
          hosted_hostedProtocol_t_2302["row"]["slot"]
              < Len(hosted_hostedProtocol_summary_2307)
            /\ hosted_hostedProtocol_summary_2307[
              (hosted_hostedProtocol_t_2302["row"]["slot"] + 1)
            ]
              = hosted_hostedProtocol_t_2302
      IN
      __QUINT_LAMBDA51((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
    [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA52(hosted_hostedProtocol___2310) == TRUE
      IN
      __QUINT_LAMBDA52((VariantGetUnsafe("None", hosted_hostedProtocol_checkpoint)))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_slotsContiguous ==
  \A hosted_hostedProtocol_i_1937 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var8 == DOMAIN hosted_hostedProtocol_rows
  IN
  IF __quint_var8 = {}
  THEN {}
  ELSE (__quint_var8 \union {0}) \ {(Len(hosted_hostedProtocol_rows))}:
    hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1937 + 1)]["slot"]
      = hosted_hostedProtocol_i_1937

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_revisionsInOrder ==
  \A hosted_hostedProtocol_v_1967 \in hosted_hostedProtocol_VOTERS:
    LET (*
      @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
    *)
    hosted_hostedProtocol_mine ==
      (LET (*
        @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA61(__quint_var9, __QUINT_LAMBDA60) ==
        IF LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA59(hosted_hostedProtocol_c_1949) ==
          hosted_hostedProtocol_c_1949["voter"] = hosted_hostedProtocol_v_1967
        IN
        __QUINT_LAMBDA59(__QUINT_LAMBDA60)
        THEN Append(__quint_var9, __QUINT_LAMBDA60)
        ELSE __quint_var9
      IN
      ApaFoldSeqLeft(__QUINT_LAMBDA61, <<>>, hosted_hostedProtocol_rows))
    IN
    \A hosted_hostedProtocol_i_1964 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var10 == DOMAIN hosted_hostedProtocol_mine
    IN
    IF __quint_var10 = {}
    THEN {}
    ELSE (__quint_var10 \union {0}) \ {(Len((hosted_hostedProtocol_mine)))}:
      (hosted_hostedProtocol_mine)[(hosted_hostedProtocol_i_1964 + 1)][
        "revision"
      ]
        = hosted_hostedProtocol_i_1964 + 1

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_insideTheWindow ==
  \A hosted_hostedProtocol_i_2005 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var11 == DOMAIN hosted_hostedProtocol_rows
  IN
  IF __quint_var11 = {}
  THEN {}
  ELSE (__quint_var11 \union {0}) \ {(Len(hosted_hostedProtocol_rows))}:
    hosted_hostedProtocol_START
        <= hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_2005 + 1)][
          "time"
        ]
      /\ hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_2005 + 1)]["time"]
        < hosted_hostedProtocol_STOP
      /\ (hosted_hostedProtocol_i_2005 = 0
        \/ hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_2005 - 1 + 1)][
          "time"
        ]
          <= hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_2005 + 1)][
            "time"
          ])

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_evidenceIsArchived ==
  \A hosted_hostedProtocol_i_2096 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var12 == DOMAIN hosted_hostedProtocol_evidence
  IN
  IF __quint_var12 = {}
  THEN {}
  ELSE (__quint_var12 \union {0}) \ {(Len(hosted_hostedProtocol_evidence))}:
    hosted_hostedProtocol_i_2096 \in DOMAIN hosted_hostedProtocol_archive
      /\ hosted_hostedProtocol_archive[hosted_hostedProtocol_i_2096]
        = hosted_hostedProtocol_evidence[(hosted_hostedProtocol_i_2096 + 1)]
      /\ hosted_hostedProtocol_evidence[(hosted_hostedProtocol_i_2096 + 1)][
        "row"
      ]
        = hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_2096 + 1)]

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
hosted_hostedProtocol_packetOf(hosted_hostedProtocol_c_4072) ==
  [voter |-> hosted_hostedProtocol_c_4072["voter"],
    revision |-> hosted_hostedProtocol_c_4072["revision"],
    ballot |-> hosted_hostedProtocol_c_4072["ballot"],
    flaw |-> hosted_hostedProtocol_Sound]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_oneReceiptPerSlot ==
  \A hosted_hostedProtocol_a_2195 \in hosted_hostedProtocol_released:
    \A hosted_hostedProtocol_b_2193 \in hosted_hostedProtocol_released:
      hosted_hostedProtocol_a_2195["row"]["slot"]
        = hosted_hostedProtocol_b_2193["row"]["slot"]
        => hosted_hostedProtocol_a_2195 = hosted_hostedProtocol_b_2193

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Str);
*)
hosted_hostedProtocol_receiptStatus(hosted_hostedProtocol_rows_3907, hosted_hostedProtocol_b_3907,
hosted_hostedProtocol_t_3907) ==
  IF hosted_hostedProtocol_t_3907["slot"]
    >= hosted_hostedProtocol_b_3907["count"]
  THEN "outside-close"
  ELSE IF ~(hosted_hostedProtocol_rows_3907[
      (hosted_hostedProtocol_t_3907["slot"] + 1)
    ][
      "time"
    ]
      = hosted_hostedProtocol_t_3907["time"]
    /\ hosted_hostedProtocol_sameTracker(hosted_hostedProtocol_rows_3907[
      (hosted_hostedProtocol_t_3907["slot"] + 1)
    ], hosted_hostedProtocol_t_3907))
  THEN "slot-conflict"
  ELSE IF hosted_hostedProtocol_sameTracker(hosted_hostedProtocol_b_3907[
    "effective"
  ][
    hosted_hostedProtocol_t_3907["voter"]
  ], hosted_hostedProtocol_t_3907)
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
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => { reply: Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }), rows: Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) });
*)
hosted_hostedProtocol_submitted(hosted_hostedProtocol_held_522, hosted_hostedProtocol_kept_522,
hosted_hostedProtocol_isFrozen_522, hosted_hostedProtocol_isEnded_522, hosted_hostedProtocol_time_522,
hosted_hostedProtocol_p_522) ==
  LET (*
    @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
  *)
  hosted_hostedProtocol_first ==
    hosted_hostedProtocol_inspected(hosted_hostedProtocol_held_522, hosted_hostedProtocol_kept_522,
    hosted_hostedProtocol_isFrozen_522, hosted_hostedProtocol_isEnded_522, hosted_hostedProtocol_time_522,
    hosted_hostedProtocol_p_522)
  IN
  IF hosted_hostedProtocol_first /= hosted_hostedProtocol_Verifying
  THEN [rows |-> hosted_hostedProtocol_held_522,
    reply |-> hosted_hostedProtocol_first]
  ELSE IF hosted_hostedProtocol_p_522["flaw"] = hosted_hostedProtocol_BadProof
  THEN [rows |-> hosted_hostedProtocol_held_522,
    reply |-> hosted_hostedProtocol_Refused("invalid-contest-proof")]
  ELSE LET (*
    @type: (() => { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
  *)
  hosted_hostedProtocol_row ==
    [slot |-> Len(hosted_hostedProtocol_held_522),
      time |-> hosted_hostedProtocol_time_522,
      voter |-> hosted_hostedProtocol_p_522["voter"],
      revision |-> hosted_hostedProtocol_p_522["revision"],
      ballot |-> hosted_hostedProtocol_p_522["ballot"]]
  IN
  [rows |-> Append(hosted_hostedProtocol_held_522, (hosted_hostedProtocol_row)),
    reply |-> hosted_hostedProtocol_Pending]

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_lookup(hosted_hostedProtocol_v_1046) ==
  LET (*
    @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
  *)
  hosted_hostedProtocol_found ==
    hosted_hostedProtocol_looked(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_v_1046)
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
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
hosted_hostedProtocol_replay(hosted_hostedProtocol_rows_3824, hosted_hostedProtocol_roll_3824,
hosted_hostedProtocol_start_3824, hosted_hostedProtocol_stop_3824) ==
  (LET (*
    @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
  *)
  __QUINT_LAMBDA27(hosted_hostedProtocol_b_3822, hosted_hostedProtocol_c_3822) ==
    hosted_hostedProtocol_admit(hosted_hostedProtocol_b_3822, hosted_hostedProtocol_c_3822,
    hosted_hostedProtocol_roll_3824, hosted_hostedProtocol_start_3824, hosted_hostedProtocol_stop_3824)
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA27, (hosted_hostedProtocol_emptyBoard), hosted_hostedProtocol_rows_3824))

(*
  @type: (() => Set({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }));
*)
hosted_hostedProtocol_PACKETS ==
  {
    (LET (*
      @type: (() => Str);
    *)
    hosted_hostedProtocol_b ==
      hosted_hostedProtocol_quintTupledLambdaParam218_231[3]
    IN
    LET (*
      @type: (() => Int);
    *)
    hosted_hostedProtocol_r ==
      hosted_hostedProtocol_quintTupledLambdaParam218_231[2]
    IN
    LET (*
      @type: (() => Str);
    *)
    hosted_hostedProtocol_v ==
      hosted_hostedProtocol_quintTupledLambdaParam218_231[1]
    IN
    [voter |-> hosted_hostedProtocol_v,
      revision |-> hosted_hostedProtocol_r,
      ballot |-> hosted_hostedProtocol_b,
      flaw |-> hosted_hostedProtocol_Sound]):
      hosted_hostedProtocol_quintTupledLambdaParam218_231 \in
        hosted_hostedProtocol_SIGNERS
          \X (1 .. hosted_hostedProtocol_MAX_REVISION)
          \X hosted_hostedProtocol_BALLOTS
  }
    \union {
      (LET (*
        @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
      *)
      hosted_hostedProtocol_f ==
        hosted_hostedProtocol_quintTupledLambdaParam255_272[4]
      IN
      LET (*
        @type: (() => Str);
      *)
      hosted_hostedProtocol_b ==
        hosted_hostedProtocol_quintTupledLambdaParam255_272[3]
      IN
      LET (*
        @type: (() => Int);
      *)
      hosted_hostedProtocol_r ==
        hosted_hostedProtocol_quintTupledLambdaParam255_272[2]
      IN
      LET (*
        @type: (() => Str);
      *)
      hosted_hostedProtocol_v ==
        hosted_hostedProtocol_quintTupledLambdaParam255_272[1]
      IN
      [voter |-> hosted_hostedProtocol_v,
        revision |-> hosted_hostedProtocol_r,
        ballot |-> hosted_hostedProtocol_b,
        flaw |-> hosted_hostedProtocol_f]):
        hosted_hostedProtocol_quintTupledLambdaParam255_272 \in
          hosted_hostedProtocol_SIGNERS
            \X (1 .. hosted_hostedProtocol_MAX_REVISION)
            \X hosted_hostedProtocol_FLAWED
            \X { (hosted_hostedProtocol_Unsigned),
              (hosted_hostedProtocol_BadProof) }
    }

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_inspect(hosted_hostedProtocol_rules_4253, hosted_hostedProtocol_rows_4253,
hosted_hostedProtocol_isFrozen_4253, hosted_hostedProtocol_isEnded_4253, hosted_hostedProtocol_time_4253,
hosted_hostedProtocol_p_4253) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_old ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_rows_4253, hosted_hostedProtocol_p_4253[
      "voter"
    ], hosted_hostedProtocol_p_4253["revision"])
  IN
  LET (*
    @type: (() => Int);
  *)
  hosted_hostedProtocol_n == Len(hosted_hostedProtocol_rows_4253)
  IN
  IF Len((hosted_hostedProtocol_old)) > 0
  THEN hosted_hostedProtocol_retried((hosted_hostedProtocol_old)[(0 + 1)], hosted_hostedProtocol_p_4253)
  ELSE IF ((hosted_hostedProtocol_isFrozen_4253
        \/ hosted_hostedProtocol_isEnded_4253)
      \/ hosted_hostedProtocol_time_4253
        < hosted_hostedProtocol_rules_4253["start"])
    \/ hosted_hostedProtocol_time_4253
      >= hosted_hostedProtocol_rules_4253["stop"]
  THEN hosted_hostedProtocol_Refuse("outside-window")
  ELSE IF hosted_hostedProtocol_n >= 4294967295
    \/ (hosted_hostedProtocol_n > 0
      /\ hosted_hostedProtocol_time_4253
        < hosted_hostedProtocol_rows_4253[(hosted_hostedProtocol_n - 1 + 1)][
          "time"
        ])
  THEN hosted_hostedProtocol_Refuse("invalid-clock-or-size")
  ELSE IF hosted_hostedProtocol_p_4253["revision"]
    /= hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_rows_4253, hosted_hostedProtocol_p_4253[
      "voter"
    ])
      + 1
  THEN hosted_hostedProtocol_Refuse("revision-conflict")
  ELSE hosted_hostedProtocol_Verify

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_precheckReadsClock(hosted_hostedProtocol_rules_4143, hosted_hostedProtocol_rows_4143,
hosted_hostedProtocol_p_4143) ==
  (hosted_hostedProtocol_p_4143["flaw"] /= hosted_hostedProtocol_Unsigned
      /\ hosted_hostedProtocol_p_4143["voter"]
        \in hosted_hostedProtocol_rules_4143["roll"])
    /\ hosted_hostedProtocol_fresh(hosted_hostedProtocol_rows_4143, hosted_hostedProtocol_p_4143)

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_releasedIsRetained ==
  \A hosted_hostedProtocol_t_2141 \in hosted_hostedProtocol_released:
    hosted_hostedProtocol_t_2141["row"]["slot"] < hosted_hostedProtocol_retained
      /\ hosted_hostedProtocol_evidence[
        (hosted_hostedProtocol_t_2141["row"]["slot"] + 1)
      ]
        = hosted_hostedProtocol_t_2141

(*
  @type: (() => Bool);
*)
q_init == hosted_hostedProtocol_init

(*
  @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
*)
hosted_hostedProtocol_acknowledged ==
  SubSeq(hosted_hostedProtocol_rows, (0 + 1), (hosted_hostedProtocol_retained))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_archiveHoldsReservedRows ==
  \A hosted_hostedProtocol_s_2119 \in DOMAIN hosted_hostedProtocol_archive:
    hosted_hostedProtocol_s_2119 <= hosted_hostedProtocol_retained
      /\ hosted_hostedProtocol_s_2119 < Len(hosted_hostedProtocol_rows)
      /\ hosted_hostedProtocol_archive[hosted_hostedProtocol_s_2119]["row"]
        = hosted_hostedProtocol_rows[(hosted_hostedProtocol_s_2119 + 1)]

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
hosted_hostedProtocol_fetch(hosted_hostedProtocol_w_1086) ==
  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1086]
      = hosted_hostedProtocol_Idle
    /\ Len(hosted_hostedProtocol_evidence) < Len(hosted_hostedProtocol_rows)
    /\ ~hosted_hostedProtocol_frozen
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1086] =
            hosted_hostedProtocol_Fetched(hosted_hostedProtocol_rows[
              (Len(hosted_hostedProtocol_evidence) + 1)
            ])
      ]
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_probe(hosted_hostedProtocol_w_1153) ==
  hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1153] =
            CASE VariantTag(hosted_hostedProtocol_stage[
                hosted_hostedProtocol_w_1153
              ])
                = "Fetched"
                -> LET (*
                  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA0(hosted_hostedProtocol_row_1120) ==
                  IF hosted_hostedProtocol_row_1120["slot"]
                    \in DOMAIN hosted_hostedProtocol_archive
                  THEN hosted_hostedProtocol_Retained([row |->
                      hosted_hostedProtocol_row_1120,
                    object |->
                      hosted_hostedProtocol_archive[
                        hosted_hostedProtocol_row_1120["slot"]
                      ]])
                  ELSE hosted_hostedProtocol_Missing(hosted_hostedProtocol_row_1120)
                IN
                __QUINT_LAMBDA0((VariantGetUnsafe("Fetched", hosted_hostedProtocol_stage[
                  hosted_hostedProtocol_w_1153
                ])))
              [] OTHER
                -> (LET (*
                  @type: ((b) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA1(hosted_hostedProtocol___1123) ==
                  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1153]
                IN
                __QUINT_LAMBDA1({}))
      ]
    /\ (CASE VariantTag(hosted_hostedProtocol_stage[
        hosted_hostedProtocol_w_1153
      ])
        = "Fetched"
        -> LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA2(hosted_hostedProtocol___1135) == TRUE
        IN
        __QUINT_LAMBDA2((VariantGetUnsafe("Fetched", hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1153
        ])))
      [] OTHER
        -> (LET (*
          @type: ((a) => Bool);
        *)
        __QUINT_LAMBDA3(hosted_hostedProtocol___1138) == FALSE
        IN
        __QUINT_LAMBDA3({})))
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: ((Str, Bool) => Bool);
*)
hosted_hostedProtocol_write(hosted_hostedProtocol_w_1246, hosted_hostedProtocol_heard_1246) ==
  hosted_hostedProtocol_signed < hosted_hostedProtocol_MAX_SIGNATURES
    /\ (CASE VariantTag(hosted_hostedProtocol_stage[
        hosted_hostedProtocol_w_1246
      ])
        = "Missing"
        -> LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA4(hosted_hostedProtocol___1170) == TRUE
        IN
        __QUINT_LAMBDA4((VariantGetUnsafe("Missing", hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1246
        ])))
      [] OTHER
        -> (LET (*
          @type: ((c) => Bool);
        *)
        __QUINT_LAMBDA5(hosted_hostedProtocol___1173) == FALSE
        IN
        __QUINT_LAMBDA5({})))
    /\ hosted_hostedProtocol_archive'
      := (CASE VariantTag(hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1246
        ])
          = "Missing"
          -> LET (*
            @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => (Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA6(hosted_hostedProtocol_row_1199) ==
            IF hosted_hostedProtocol_row_1199["slot"]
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
                {hosted_hostedProtocol_row_1199["slot"]} \union __quint_var1 |->
                IF __quint_var2 = hosted_hostedProtocol_row_1199["slot"]
                THEN [row |-> hosted_hostedProtocol_row_1199,
                  salt |-> hosted_hostedProtocol_signed]
                ELSE (__quint_var0)[__quint_var2]
            ]
          IN
          __QUINT_LAMBDA6((VariantGetUnsafe("Missing", hosted_hostedProtocol_stage[
            hosted_hostedProtocol_w_1246
          ])))
        [] OTHER
          -> (LET (*
            @type: ((d) => (Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA7(hosted_hostedProtocol___1202) ==
            hosted_hostedProtocol_archive
          IN
          __QUINT_LAMBDA7({})))
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1246] =
            CASE VariantTag(hosted_hostedProtocol_stage[
                hosted_hostedProtocol_w_1246
              ])
                = "Missing"
                -> LET (*
                  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA8(hosted_hostedProtocol_row_1221) ==
                  IF hosted_hostedProtocol_heard_1246
                  THEN hosted_hostedProtocol_Created(hosted_hostedProtocol_row_1221)
                  ELSE hosted_hostedProtocol_Idle
                IN
                __QUINT_LAMBDA8((VariantGetUnsafe("Missing", hosted_hostedProtocol_stage[
                  hosted_hostedProtocol_w_1246
                ])))
              [] OTHER
                -> (LET (*
                  @type: ((e) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA9(hosted_hostedProtocol___1224) ==
                  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1246]
                IN
                __QUINT_LAMBDA9({}))
      ]
    /\ hosted_hostedProtocol_signed' := hosted_hostedProtocol_signed + 1
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_readBack(hosted_hostedProtocol_w_1332) ==
  (CASE VariantTag(hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1332])
        = "Created"
        -> LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA10(hosted_hostedProtocol___1258) == TRUE
        IN
        __QUINT_LAMBDA10((VariantGetUnsafe("Created", hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1332
        ])))
      [] OTHER
        -> (LET (*
          @type: ((f) => Bool);
        *)
        __QUINT_LAMBDA11(hosted_hostedProtocol___1261) == FALSE
        IN
        __QUINT_LAMBDA11({})))
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1332] =
            CASE VariantTag(hosted_hostedProtocol_stage[
                hosted_hostedProtocol_w_1332
              ])
                = "Created"
                -> LET (*
                  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA12(hosted_hostedProtocol_row_1291) ==
                  IF hosted_hostedProtocol_row_1291["slot"]
                    \in DOMAIN hosted_hostedProtocol_archive
                  THEN hosted_hostedProtocol_Retained([row |->
                      hosted_hostedProtocol_row_1291,
                    object |->
                      hosted_hostedProtocol_archive[
                        hosted_hostedProtocol_row_1291["slot"]
                      ]])
                  ELSE hosted_hostedProtocol_Idle
                IN
                __QUINT_LAMBDA12((VariantGetUnsafe("Created", hosted_hostedProtocol_stage[
                  hosted_hostedProtocol_w_1332
                ])))
              [] OTHER
                -> (LET (*
                  @type: ((g) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA13(hosted_hostedProtocol___1294) ==
                  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1332]
                IN
                __QUINT_LAMBDA13({}))
      ]
    /\ hosted_hostedProtocol_reply'
      := (CASE VariantTag(hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1332
        ])
          = "Created"
          -> LET (*
            @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
          *)
          __QUINT_LAMBDA14(hosted_hostedProtocol_row_1315) ==
            IF hosted_hostedProtocol_row_1315["slot"]
              \in DOMAIN hosted_hostedProtocol_archive
            THEN hosted_hostedProtocol_Quiet
            ELSE hosted_hostedProtocol_Refused("missing-archive")
          IN
          __QUINT_LAMBDA14((VariantGetUnsafe("Created", hosted_hostedProtocol_stage[
            hosted_hostedProtocol_w_1332
          ])))
        [] OTHER
          -> (LET (*
            @type: ((h) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
          *)
          __QUINT_LAMBDA15(hosted_hostedProtocol___1318) ==
            hosted_hostedProtocol_Quiet
          IN
          __QUINT_LAMBDA15({})))
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_confirm(hosted_hostedProtocol_w_1501) ==
  LET (*
    @type: (() => Str);
  *)
  hosted_hostedProtocol_code ==
    hosted_hostedProtocol_confirmRefusal(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1501])
  IN
  hosted_hostedProtocol_code /= "not-retained"
    /\ hosted_hostedProtocol_evidence'
      := (CASE VariantTag(hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1501
        ])
          = "Retained"
          -> LET (*
            @type: (({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }) => Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA18(hosted_hostedProtocol_got_1460) ==
            IF hosted_hostedProtocol_code = ""
              /\ hosted_hostedProtocol_got_1460["row"]["slot"]
                = Len(hosted_hostedProtocol_evidence)
            THEN Append(hosted_hostedProtocol_evidence, hosted_hostedProtocol_got_1460[
              "object"
            ])
            ELSE hosted_hostedProtocol_evidence
          IN
          __QUINT_LAMBDA18((VariantGetUnsafe("Retained", hosted_hostedProtocol_stage[
            hosted_hostedProtocol_w_1501
          ])))
        [] OTHER
          -> (LET (*
            @type: ((j) => Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA19(hosted_hostedProtocol___1463) ==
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
          ![hosted_hostedProtocol_w_1501] = hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_rows' := hosted_hostedProtocol_rows
    /\ hosted_hostedProtocol_frozen' := hosted_hostedProtocol_frozen
    /\ hosted_hostedProtocol_ended' := hosted_hostedProtocol_ended
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_tick ==
  hosted_hostedProtocol_now < hosted_hostedProtocol_HORIZON
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now + 1
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage

(*
  @type: (({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }, Bool) => Bool);
*)
hosted_hostedProtocol_finishSubmission(hosted_hostedProtocol_p_939, hosted_hostedProtocol_resuming_939) ==
  LET (*
    @type: (() => Bool);
  *)
  hosted_hostedProtocol_failed ==
    hosted_hostedProtocol_resuming_939
      /\ hosted_hostedProtocol_p_939["flaw"] = hosted_hostedProtocol_BadProof
  IN
  LET (*
    @type: (() => { reply: Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }), rows: Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) });
  *)
  hosted_hostedProtocol_done ==
    IF hosted_hostedProtocol_failed
    THEN [rows |-> hosted_hostedProtocol_rows,
      reply |-> hosted_hostedProtocol_Refused("invalid-contest-proof")]
    ELSE hosted_hostedProtocol_submitted(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
    hosted_hostedProtocol_p_939)
  IN
  LET (*
    @type: (() => Bool);
  *)
  hosted_hostedProtocol_late ==
    (~hosted_hostedProtocol_failed
        /\ hosted_hostedProtocol_reservationReadsClock(hosted_hostedProtocol_rows,
        hosted_hostedProtocol_p_939))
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
    /\ hosted_hostedProtocol_checking'
      := (IF hosted_hostedProtocol_resuming_939
      THEN hosted_hostedProtocol_None
      ELSE hosted_hostedProtocol_checking)

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_crash(hosted_hostedProtocol_w_1530) ==
  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1530]
      /= hosted_hostedProtocol_Idle
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1530] = hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: (((Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Int, None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }))) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
*)
hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_691, hosted_hostedProtocol_count_691,
hosted_hostedProtocol_expected_691) ==
  LET (*
    @type: (() => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
  *)
  hosted_hostedProtocol_read ==
    (LET (*
      @type: ((Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })), Int) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
    *)
    __QUINT_LAMBDA33(hosted_hostedProtocol_sofar_641, hosted_hostedProtocol_i_641) ==
      CASE VariantTag(hosted_hostedProtocol_sofar_641) = "Failed"
          -> LET (*
            @type: ((Str) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA29(hosted_hostedProtocol_code_636) ==
            hosted_hostedProtocol_Failed(hosted_hostedProtocol_code_636)
          IN
          __QUINT_LAMBDA29((VariantGetUnsafe("Failed", hosted_hostedProtocol_sofar_641)))
        [] VariantTag(hosted_hostedProtocol_sofar_641) = "Whole"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA32(hosted_hostedProtocol_board_639) ==
            IF ~(hosted_hostedProtocol_i_641
              \in DOMAIN hosted_hostedProtocol_store_691)
            THEN hosted_hostedProtocol_Failed("invalid-archive-row")
            ELSE CASE VariantTag(hosted_hostedProtocol_expected_691) = "Some"
                -> LET (*
                  @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
                *)
                __QUINT_LAMBDA30(hosted_hostedProtocol_e_628) ==
                  IF hosted_hostedProtocol_store_691[
                    hosted_hostedProtocol_i_641
                  ]
                    /= hosted_hostedProtocol_e_628[
                      (hosted_hostedProtocol_i_641 + 1)
                    ]
                  THEN hosted_hostedProtocol_Failed("archive-mismatch")
                  ELSE hosted_hostedProtocol_Whole((Append(hosted_hostedProtocol_board_639,
                  hosted_hostedProtocol_store_691[hosted_hostedProtocol_i_641])))
                IN
                __QUINT_LAMBDA30((VariantGetUnsafe("Some", hosted_hostedProtocol_expected_691)))
              [] VariantTag(hosted_hostedProtocol_expected_691) = "None"
                -> LET (*
                  @type: (({ tag: Str }) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
                *)
                __QUINT_LAMBDA31(hosted_hostedProtocol___631) ==
                  hosted_hostedProtocol_Whole((Append(hosted_hostedProtocol_board_639,
                  hosted_hostedProtocol_store_691[hosted_hostedProtocol_i_641])))
                IN
                __QUINT_LAMBDA31((VariantGetUnsafe("None", hosted_hostedProtocol_expected_691)))
          IN
          __QUINT_LAMBDA32((VariantGetUnsafe("Whole", hosted_hostedProtocol_sofar_641)))
    IN
    ApaFoldSeqLeft(__QUINT_LAMBDA33, (hosted_hostedProtocol_Whole(<<>>)), ((LET (*
      @type: ((Int) => Int);
    *)
    __QUINT_LAMBDA28(__quint_var7) == (0 + __quint_var7) - 1
    IN
    MkSeq((hosted_hostedProtocol_count_691 - 0), __QUINT_LAMBDA28)))))
  IN
  CASE VariantTag((hosted_hostedProtocol_read)) = "Failed"
      -> LET (*
        @type: ((Str) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
      *)
      __QUINT_LAMBDA34(hosted_hostedProtocol_code_685) ==
        hosted_hostedProtocol_Failed(hosted_hostedProtocol_code_685)
      IN
      __QUINT_LAMBDA34((VariantGetUnsafe("Failed", (hosted_hostedProtocol_read))))
    [] VariantTag((hosted_hostedProtocol_read)) = "Whole"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
      *)
      __QUINT_LAMBDA36(hosted_hostedProtocol_board_688) ==
        IF hosted_hostedProtocol_count_691
          \in DOMAIN hosted_hostedProtocol_store_691
        THEN hosted_hostedProtocol_Failed("stale-primary")
        ELSE LET (*
          @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
        *)
        hosted_hostedProtocol_checked ==
          hosted_hostedProtocol_replay(((LET (*
            @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
          *)
          __QUINT_LAMBDA35(hosted_hostedProtocol_l_662, hosted_hostedProtocol_t_662) ==
            Append(hosted_hostedProtocol_l_662, hosted_hostedProtocol_t_662[
              "row"
            ])
          IN
          ApaFoldSeqLeft(__QUINT_LAMBDA35, <<>>, hosted_hostedProtocol_board_688))),
          (hosted_hostedProtocol_VOTERS), (hosted_hostedProtocol_START), (hosted_hostedProtocol_STOP))
        IN
        IF (hosted_hostedProtocol_checked)["error"] /= ""
        THEN hosted_hostedProtocol_Failed((hosted_hostedProtocol_checked)[
          "error"
        ])
        ELSE hosted_hostedProtocol_Whole(hosted_hostedProtocol_board_688)
      IN
      __QUINT_LAMBDA36((VariantGetUnsafe("Whole", (hosted_hostedProtocol_read))))

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_precheck(hosted_hostedProtocol_rules_4295, hosted_hostedProtocol_rows_4295,
hosted_hostedProtocol_isFrozen_4295, hosted_hostedProtocol_isEnded_4295, hosted_hostedProtocol_time_4295,
hosted_hostedProtocol_p_4295) ==
  IF hosted_hostedProtocol_p_4295["flaw"] = hosted_hostedProtocol_Unsigned
  THEN hosted_hostedProtocol_Refuse("invalid-voter-signature")
  ELSE IF ~(hosted_hostedProtocol_p_4295["voter"]
    \in hosted_hostedProtocol_rules_4295["roll"])
  THEN hosted_hostedProtocol_Refuse("unknown-key")
  ELSE hosted_hostedProtocol_inspect(hosted_hostedProtocol_rules_4295, hosted_hostedProtocol_rows_4295,
  hosted_hostedProtocol_isFrozen_4295, hosted_hostedProtocol_isEnded_4295, hosted_hostedProtocol_time_4295,
  hosted_hostedProtocol_p_4295)

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_transact(hosted_hostedProtocol_rules_4352, hosted_hostedProtocol_rows_4352,
hosted_hostedProtocol_isFrozen_4352, hosted_hostedProtocol_isEnded_4352, hosted_hostedProtocol_time_4352,
hosted_hostedProtocol_p_4352) ==
  IF hosted_hostedProtocol_p_4352["flaw"] = hosted_hostedProtocol_BadProof
  THEN hosted_hostedProtocol_Refuse("invalid-contest-proof")
  ELSE LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  hosted_hostedProtocol_checked ==
    hosted_hostedProtocol_inspect(hosted_hostedProtocol_rules_4352, hosted_hostedProtocol_rows_4352,
    hosted_hostedProtocol_isFrozen_4352, hosted_hostedProtocol_isEnded_4352, hosted_hostedProtocol_time_4352,
    hosted_hostedProtocol_p_4352)
  IN
  IF hosted_hostedProtocol_checked /= hosted_hostedProtocol_Verify
  THEN hosted_hostedProtocol_checked
  ELSE hosted_hostedProtocol_Admit([slot |->
      Len(hosted_hostedProtocol_rows_4352),
    time |-> hosted_hostedProtocol_time_4352,
    voter |-> hosted_hostedProtocol_p_4352["voter"],
    revision |-> hosted_hostedProtocol_p_4352["revision"],
    ballot |-> hosted_hostedProtocol_p_4352["ballot"]])

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Str);
*)
hosted_hostedProtocol_hostedCode(hosted_hostedProtocol_held_2418, hosted_hostedProtocol_kept_2418,
hosted_hostedProtocol_isFrozen_2418, hosted_hostedProtocol_isEnded_2418, hosted_hostedProtocol_time_2418,
hosted_hostedProtocol_p_2418) ==
  CASE VariantTag((hosted_hostedProtocol_submitted(hosted_hostedProtocol_held_2418,
    hosted_hostedProtocol_kept_2418, hosted_hostedProtocol_isFrozen_2418, hosted_hostedProtocol_isEnded_2418,
    hosted_hostedProtocol_time_2418, hosted_hostedProtocol_p_2418))[
      "reply"
    ])
      = "Refused"
      -> LET (*
        @type: ((Str) => Str);
      *)
      __QUINT_LAMBDA47(hosted_hostedProtocol_code_2413) ==
        hosted_hostedProtocol_code_2413
      IN
      __QUINT_LAMBDA47((VariantGetUnsafe("Refused", (hosted_hostedProtocol_submitted(hosted_hostedProtocol_held_2418,
      hosted_hostedProtocol_kept_2418, hosted_hostedProtocol_isFrozen_2418, hosted_hostedProtocol_isEnded_2418,
      hosted_hostedProtocol_time_2418, hosted_hostedProtocol_p_2418))[
        "reply"
      ])))
    [] OTHER
      -> (LET (*
        @type: ((p) => Str);
      *)
      __QUINT_LAMBDA48(hosted_hostedProtocol___2416) == ""
      IN
      __QUINT_LAMBDA48({}))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_clockBack ==
  hosted_hostedProtocol_now > 0
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now - 1
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage

(*
  @type: (({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_pauseSubmission(hosted_hostedProtocol_p_981) ==
  hosted_hostedProtocol_checking = hosted_hostedProtocol_None
    /\ hosted_hostedProtocol_inspected(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
    hosted_hostedProtocol_p_981)
      = hosted_hostedProtocol_Verifying
    /\ hosted_hostedProtocol_checking'
      := hosted_hostedProtocol_Some(hosted_hostedProtocol_p_981)
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Verifying
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged

(*
  @type: ((Int, Int) => Bool);
*)
hosted_hostedProtocol_primaryRollback(hosted_hostedProtocol_keep_1767, hosted_hostedProtocol_kept_1767) ==
  hosted_hostedProtocol_keep_1767 < Len(hosted_hostedProtocol_rows)
    /\ hosted_hostedProtocol_kept_1767 <= hosted_hostedProtocol_keep_1767
    /\ hosted_hostedProtocol_kept_1767 <= Len(hosted_hostedProtocol_evidence)
    /\ hosted_hostedProtocol_rows'
      := SubSeq(hosted_hostedProtocol_rows, (0 + 1), hosted_hostedProtocol_keep_1767)
    /\ hosted_hostedProtocol_evidence'
      := SubSeq(hosted_hostedProtocol_evidence, (0 + 1), hosted_hostedProtocol_kept_1767)
    /\ hosted_hostedProtocol_frozen' := FALSE
    /\ hosted_hostedProtocol_ended' := FALSE
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_w_1751 \in hosted_hostedProtocol_WORKERS |->
          hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: ((Int) => Bool);
*)
hosted_hostedProtocol_archiveLoss(hosted_hostedProtocol_slot_1807) ==
  hosted_hostedProtocol_slot_1807 \in DOMAIN hosted_hostedProtocol_archive
    /\ hosted_hostedProtocol_archive'
      := [
        hosted_hostedProtocol_k_1785 \in
          DOMAIN hosted_hostedProtocol_archive
            \ {hosted_hostedProtocol_slot_1807} |->
          hosted_hostedProtocol_archive[hosted_hostedProtocol_k_1785]
      ]
    /\ hosted_hostedProtocol_signed' := hosted_hostedProtocol_signed
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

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
hosted_hostedProtocol_pendingIsNotAccepted ==
  \A hosted_hostedProtocol_i_2171 \in LET (*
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
      (hosted_hostedProtocol_i_2171 + 1)
    ])))
      = [rows |-> hosted_hostedProtocol_rows,
        reply |->
          IF hosted_hostedProtocol_i_2171 < hosted_hostedProtocol_retained
          THEN hosted_hostedProtocol_Accepted(hosted_hostedProtocol_evidence[
            (hosted_hostedProtocol_i_2171 + 1)
          ])
          ELSE hosted_hostedProtocol_Pending]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_receiptsVerify ==
  \A hosted_hostedProtocol_t_2214 \in hosted_hostedProtocol_released:
    hosted_hostedProtocol_receiptStatus((hosted_hostedProtocol_acknowledged), (hosted_hostedProtocol_replay((hosted_hostedProtocol_acknowledged),
    (hosted_hostedProtocol_VOTERS), (hosted_hostedProtocol_START), (hosted_hostedProtocol_STOP))),
    hosted_hostedProtocol_t_2214["row"])
      \in { "counted", "superseded" }

(*
  @type: (({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_submit(hosted_hostedProtocol_p_947) ==
  hosted_hostedProtocol_finishSubmission(hosted_hostedProtocol_p_947, FALSE)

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
            @type: ((Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
          *)
          __QUINT_LAMBDA37(hosted_hostedProtocol_code_1609) ==
            hosted_hostedProtocol_Refused(hosted_hostedProtocol_code_1609)
          IN
          __QUINT_LAMBDA37((VariantGetUnsafe("Failed", (hosted_hostedProtocol_built))))
        [] VariantTag((hosted_hostedProtocol_built)) = "Whole"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
          *)
          __QUINT_LAMBDA38(hosted_hostedProtocol_board_1612) ==
            hosted_hostedProtocol_Exported(hosted_hostedProtocol_board_1612)
          IN
          __QUINT_LAMBDA38((VariantGetUnsafe("Whole", (hosted_hostedProtocol_built)))))
    /\ hosted_hostedProtocol_checkpoint'
      := (IF hosted_hostedProtocol_settled
        /\ hosted_hostedProtocol_checkpoint = hosted_hostedProtocol_None
      THEN CASE VariantTag((hosted_hostedProtocol_built)) = "Failed"
          -> LET (*
            @type: ((Str) => None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA39(hosted_hostedProtocol___1629) ==
            hosted_hostedProtocol_None
          IN
          __QUINT_LAMBDA39((VariantGetUnsafe("Failed", (hosted_hostedProtocol_built))))
        [] VariantTag((hosted_hostedProtocol_built)) = "Whole"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA40(hosted_hostedProtocol_board_1632) ==
            hosted_hostedProtocol_Some(hosted_hostedProtocol_board_1632)
          IN
          __QUINT_LAMBDA40((VariantGetUnsafe("Whole", (hosted_hostedProtocol_built))))
      ELSE hosted_hostedProtocol_checkpoint)
    /\ hosted_hostedProtocol_released' := hosted_hostedProtocol_released
    /\ hosted_hostedProtocol_rows' := hosted_hostedProtocol_rows
    /\ hosted_hostedProtocol_evidence' := hosted_hostedProtocol_evidence
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: (((Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
*)
hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_store_723, hosted_hostedProtocol_summary_723) ==
  CASE VariantTag((hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_723,
    (Len(hosted_hostedProtocol_summary_723)), (hosted_hostedProtocol_None))))
      = "Failed"
      -> LET (*
        @type: ((Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA41(hosted_hostedProtocol_code_718) ==
        hosted_hostedProtocol_Refused(hosted_hostedProtocol_code_718)
      IN
      __QUINT_LAMBDA41((VariantGetUnsafe("Failed", (hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_723,
      (Len(hosted_hostedProtocol_summary_723)), (hosted_hostedProtocol_None))))))
    [] VariantTag((hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_723,
    (Len(hosted_hostedProtocol_summary_723)), (hosted_hostedProtocol_None))))
      = "Whole"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
      *)
      __QUINT_LAMBDA42(hosted_hostedProtocol_board_721) ==
        IF hosted_hostedProtocol_board_721 = hosted_hostedProtocol_summary_723
        THEN hosted_hostedProtocol_Recovered(hosted_hostedProtocol_board_721)
        ELSE hosted_hostedProtocol_Refused("recovery-mismatch")
      IN
      __QUINT_LAMBDA42((VariantGetUnsafe("Whole", (hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_723,
      (Len(hosted_hostedProtocol_summary_723)), (hosted_hostedProtocol_None))))))

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Str);
*)
hosted_hostedProtocol_localCode(hosted_hostedProtocol_held_2383, hosted_hostedProtocol_isFrozen_2383,
hosted_hostedProtocol_isEnded_2383, hosted_hostedProtocol_time_2383, hosted_hostedProtocol_p_2383) ==
  LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  hosted_hostedProtocol_first ==
    hosted_hostedProtocol_precheck((hosted_hostedProtocol_RULES), hosted_hostedProtocol_held_2383,
    hosted_hostedProtocol_isFrozen_2383, hosted_hostedProtocol_isEnded_2383, hosted_hostedProtocol_time_2383,
    hosted_hostedProtocol_p_2383)
  IN
  CASE VariantTag((IF hosted_hostedProtocol_first = hosted_hostedProtocol_Verify
    THEN hosted_hostedProtocol_transact((hosted_hostedProtocol_RULES), hosted_hostedProtocol_held_2383,
    hosted_hostedProtocol_isFrozen_2383, hosted_hostedProtocol_isEnded_2383, hosted_hostedProtocol_time_2383,
    hosted_hostedProtocol_p_2383)
    ELSE hosted_hostedProtocol_first))
      = "Refuse"
      -> LET (*
        @type: ((Str) => Str);
      *)
      __QUINT_LAMBDA45(hosted_hostedProtocol_code_2377) ==
        hosted_hostedProtocol_code_2377
      IN
      __QUINT_LAMBDA45((VariantGetUnsafe("Refuse", (IF hosted_hostedProtocol_first
        = hosted_hostedProtocol_Verify
      THEN hosted_hostedProtocol_transact((hosted_hostedProtocol_RULES), hosted_hostedProtocol_held_2383,
      hosted_hostedProtocol_isFrozen_2383, hosted_hostedProtocol_isEnded_2383, hosted_hostedProtocol_time_2383,
      hosted_hostedProtocol_p_2383)
      ELSE hosted_hostedProtocol_first))))
    [] OTHER
      -> (LET (*
        @type: ((o) => Str);
      *)
      __QUINT_LAMBDA46(hosted_hostedProtocol___2380) == ""
      IN
      __QUINT_LAMBDA46({}))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_resumeSubmission ==
  CASE VariantTag(hosted_hostedProtocol_checking) = "Some"
      -> LET (*
        @type: (({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
      *)
      __QUINT_LAMBDA49(hosted_hostedProtocol_p_1006) ==
        hosted_hostedProtocol_finishSubmission(hosted_hostedProtocol_p_1006, TRUE)
      IN
      __QUINT_LAMBDA49((VariantGetUnsafe("Some", hosted_hostedProtocol_checking)))
    [] VariantTag(hosted_hostedProtocol_checking) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA50(hosted_hostedProtocol___1009) ==
        FALSE
          /\ hosted_hostedProtocol_primaryUnchanged
          /\ hosted_hostedProtocol_archiveUnchanged
          /\ hosted_hostedProtocol_historyUnchanged
          /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
          /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
          /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking
          /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
      IN
      __QUINT_LAMBDA50((VariantGetUnsafe("None", hosted_hostedProtocol_checking)))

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
hosted_hostedProtocol_reservesWhatLocalAdmits ==
  \A hosted_hostedProtocol_p_2066 \in hosted_hostedProtocol_PACKETS:
    LET (*
      @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
    *)
    hosted_hostedProtocol_first ==
      hosted_hostedProtocol_precheck((hosted_hostedProtocol_RULES), hosted_hostedProtocol_rows,
      hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
      hosted_hostedProtocol_p_2066)
    IN
    LET (*
      @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
    *)
    hosted_hostedProtocol_local ==
      IF hosted_hostedProtocol_first = hosted_hostedProtocol_Verify
      THEN hosted_hostedProtocol_transact((hosted_hostedProtocol_RULES), hosted_hostedProtocol_rows,
      hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
      hosted_hostedProtocol_p_2066)
      ELSE hosted_hostedProtocol_first
    IN
    (hosted_hostedProtocol_submitted(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
    hosted_hostedProtocol_p_2066))[
      "rows"
    ]
      = hosted_hostedProtocol_rowsAfter(hosted_hostedProtocol_rows, (hosted_hostedProtocol_local))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_recover ==
  hosted_hostedProtocol_checkpoint /= hosted_hostedProtocol_None
    /\ hosted_hostedProtocol_reply'
      := (CASE VariantTag(hosted_hostedProtocol_checkpoint) = "Some"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
          *)
          __QUINT_LAMBDA43(hosted_hostedProtocol_summary_1671) ==
            hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_archive, hosted_hostedProtocol_summary_1671)
          IN
          __QUINT_LAMBDA43((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
        [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
          -> LET (*
            @type: (({ tag: Str }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
          *)
          __QUINT_LAMBDA44(hosted_hostedProtocol___1674) ==
            hosted_hostedProtocol_Quiet
          IN
          __QUINT_LAMBDA44((VariantGetUnsafe("None", hosted_hostedProtocol_checkpoint))))
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now
    /\ hosted_hostedProtocol_checking' := hosted_hostedProtocol_checking

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_adaptersAgree ==
  \A hosted_hostedProtocol_p_2464 \in hosted_hostedProtocol_PACKETS:
    hosted_hostedProtocol_localCode(hosted_hostedProtocol_rows, hosted_hostedProtocol_frozen,
      hosted_hostedProtocol_ended, hosted_hostedProtocol_now, hosted_hostedProtocol_p_2464)
        = hosted_hostedProtocol_hostedCode(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
        hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
        hosted_hostedProtocol_p_2464)
      /\ (hosted_hostedProtocol_precheck((hosted_hostedProtocol_RULES), hosted_hostedProtocol_rows,
      hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
      hosted_hostedProtocol_p_2464)
        = hosted_hostedProtocol_Verify)
        = (hosted_hostedProtocol_inspected(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
        hosted_hostedProtocol_frozen, hosted_hostedProtocol_ended, hosted_hostedProtocol_now,
        hosted_hostedProtocol_p_2464)
          = hosted_hostedProtocol_Verifying)
      /\ hosted_hostedProtocol_precheckReadsClock((hosted_hostedProtocol_RULES),
      hosted_hostedProtocol_rows, hosted_hostedProtocol_p_2464)
        = hosted_hostedProtocol_reservationReadsClock(hosted_hostedProtocol_rows,
        hosted_hostedProtocol_p_2464)

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_recoveryReproducesTheBoard ==
  CASE VariantTag(hosted_hostedProtocol_checkpoint) = "Some"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Bool);
      *)
      __QUINT_LAMBDA53(hosted_hostedProtocol_summary_2245) ==
        hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_archive, hosted_hostedProtocol_summary_2245)
          = hosted_hostedProtocol_Recovered(hosted_hostedProtocol_summary_2245)
      IN
      __QUINT_LAMBDA53((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
    [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA54(hosted_hostedProtocol___2248) == TRUE
      IN
      __QUINT_LAMBDA54((VariantGetUnsafe("None", hosted_hostedProtocol_checkpoint)))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_recoveryNeverInvents ==
  CASE VariantTag(hosted_hostedProtocol_checkpoint) = "Some"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Bool);
      *)
      __QUINT_LAMBDA57(hosted_hostedProtocol_summary_2275) ==
        LET (*
          @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str) | Verifying({ tag: Str }));
        *)
        hosted_hostedProtocol_outcome ==
          hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_archive, hosted_hostedProtocol_summary_2275)
        IN
        hosted_hostedProtocol_outcome
            = hosted_hostedProtocol_Recovered(hosted_hostedProtocol_summary_2275)
          \/ (CASE VariantTag((hosted_hostedProtocol_outcome)) = "Refused"
              -> LET (*
                @type: ((Str) => Bool);
              *)
              __QUINT_LAMBDA55(hosted_hostedProtocol___2265) == TRUE
              IN
              __QUINT_LAMBDA55((VariantGetUnsafe("Refused", (hosted_hostedProtocol_outcome))))
            [] OTHER
              -> (LET (*
                @type: ((q) => Bool);
              *)
              __QUINT_LAMBDA56(hosted_hostedProtocol___2268) == FALSE
              IN
              __QUINT_LAMBDA56({})))
      IN
      __QUINT_LAMBDA57((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
    [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA58(hosted_hostedProtocol___2278) == TRUE
      IN
      __QUINT_LAMBDA58((VariantGetUnsafe("None", hosted_hostedProtocol_checkpoint)))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_submitAny ==
  \E hosted_hostedProtocol_p \in hosted_hostedProtocol_PACKETS:
    hosted_hostedProtocol_submit(hosted_hostedProtocol_p)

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
  ((((((((((((((hosted_hostedProtocol_slotsContiguous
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
      /\ hosted_hostedProtocol_adaptersAgree)

(*
  @type: (() => Bool);
*)
q_step == hosted_hostedProtocol_step

================================================================================
