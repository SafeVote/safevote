-------------------------------- MODULE hosted --------------------------------

EXTENDS Integers, Sequences, FiniteSets, TLC, Apalache, Variants

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: ((Int, Int, Str, Int, Str) => { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
*)
row(s_2202, t_2202, v_2202, r_2202, b_2202) ==
  [slot |-> s_2202,
    time |-> t_2202,
    voter |-> v_2202,
    revision |-> r_2202,
    ballot |-> b_2202]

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
hosted_hostedProtocol_confirmRefusal(hosted_hostedProtocol_held_1185, hosted_hostedProtocol_kept_1185,
hosted_hostedProtocol_s_1185) ==
  CASE VariantTag(hosted_hostedProtocol_s_1185) = "Retained"
      -> LET (*
        @type: (({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }) => Str);
      *)
      __QUINT_LAMBDA16(hosted_hostedProtocol_got_1180) ==
        IF hosted_hostedProtocol_got_1180["object"]["row"]
          /= hosted_hostedProtocol_got_1180["row"]
        THEN "archive-conflict"
        ELSE IF hosted_hostedProtocol_got_1180["row"]["slot"]
            >= Len(hosted_hostedProtocol_held_1185)
          \/ hosted_hostedProtocol_got_1180["row"]["slot"]
            > Len(hosted_hostedProtocol_kept_1185)
        THEN "out-of-order"
        ELSE IF hosted_hostedProtocol_got_1180["object"]["row"]
          /= hosted_hostedProtocol_held_1185[
            (hosted_hostedProtocol_got_1180["row"]["slot"] + 1)
          ]
        THEN "archive-mismatch"
        ELSE IF hosted_hostedProtocol_got_1180["row"]["slot"]
            < Len(hosted_hostedProtocol_kept_1185)
          /\ hosted_hostedProtocol_kept_1185[
            (hosted_hostedProtocol_got_1180["row"]["slot"] + 1)
          ]
            /= hosted_hostedProtocol_got_1180["object"]
        THEN "conflicting-archive"
        ELSE ""
      IN
      __QUINT_LAMBDA16((VariantGetUnsafe("Retained", hosted_hostedProtocol_s_1185)))
    [] OTHER
      -> (LET (*
        @type: ((i) => Str);
      *)
      __QUINT_LAMBDA17(hosted_hostedProtocol___1183) == "not-retained"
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
hosted_hostedProtocol_stored(hosted_hostedProtocol_rows_3348, hosted_hostedProtocol_voter_3348,
hosted_hostedProtocol_revision_3348) ==
  (LET (*
    @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  __QUINT_LAMBDA22(__quint_var3, __QUINT_LAMBDA21) ==
    IF LET (*
      @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
    *)
    __QUINT_LAMBDA20(hosted_hostedProtocol_c_3346) ==
      hosted_hostedProtocol_c_3346["voter"] = hosted_hostedProtocol_voter_3348
        /\ hosted_hostedProtocol_c_3346["revision"]
          = hosted_hostedProtocol_revision_3348
    IN
    __QUINT_LAMBDA20(__QUINT_LAMBDA21)
    THEN Append(__quint_var3, __QUINT_LAMBDA21)
    ELSE __quint_var3
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA22, <<>>, hosted_hostedProtocol_rows_3348))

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
hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_rows_3378, hosted_hostedProtocol_voter_3378) ==
  (LET (*
    @type: ((Int, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Int);
  *)
  __QUINT_LAMBDA23(hosted_hostedProtocol_m_3376, hosted_hostedProtocol_c_3376) ==
    IF hosted_hostedProtocol_c_3376["voter"] = hosted_hostedProtocol_voter_3378
      /\ hosted_hostedProtocol_c_3376["revision"] > hosted_hostedProtocol_m_3376
    THEN hosted_hostedProtocol_c_3376["revision"]
    ELSE hosted_hostedProtocol_m_3376
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA23, 0, hosted_hostedProtocol_rows_3378))

(*
  @type: ((Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str)) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
*)
hosted_hostedProtocol_tickets(hosted_hostedProtocol_o_680) ==
  CASE VariantTag(hosted_hostedProtocol_o_680) = "Accepted"
      -> LET (*
        @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
      *)
      __QUINT_LAMBDA24(hosted_hostedProtocol_t_672) ==
        {hosted_hostedProtocol_t_672}
      IN
      __QUINT_LAMBDA24((VariantGetUnsafe("Accepted", hosted_hostedProtocol_o_680)))
    [] VariantTag(hosted_hostedProtocol_o_680) = "Latest"
      -> LET (*
        @type: (({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
      *)
      __QUINT_LAMBDA25(hosted_hostedProtocol_t_675) ==
        {hosted_hostedProtocol_t_675}
      IN
      __QUINT_LAMBDA25((VariantGetUnsafe("Latest", hosted_hostedProtocol_o_680)))
    [] OTHER
      -> (LET (*
        @type: ((l) => Set({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
      *)
      __QUINT_LAMBDA26(hosted_hostedProtocol___678) == {}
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
hosted_hostedProtocol_nextRevision(hosted_hostedProtocol_effective_3017, hosted_hostedProtocol_voter_3017) ==
  IF hosted_hostedProtocol_voter_3017
    \in DOMAIN hosted_hostedProtocol_effective_3017
  THEN hosted_hostedProtocol_effective_3017[hosted_hostedProtocol_voter_3017][
    "revision"
  ]
    + 1
  ELSE 1

(*
  @type: ((m) => None({ tag: Str }) | Some(m));
*)
hosted_hostedProtocol_Some(hosted_hostedProtocol___SomeParam_2965) ==
  Variant("Some", hosted_hostedProtocol___SomeParam_2965)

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
hosted_hostedProtocol_Refuse(hosted_hostedProtocol___RefuseParam_3322) ==
  Variant("Refuse", hosted_hostedProtocol___RefuseParam_3322)

(*
  @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
*)
hosted_hostedProtocol_Sound == Variant("Sound", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Again(hosted_hostedProtocol___AgainParam_3316) ==
  Variant("Again", hosted_hostedProtocol___AgainParam_3316)

(*
  @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Verify == Variant("Verify", [tag |-> "UNIT"])

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_Admit(hosted_hostedProtocol___AdmitParam_3310) ==
  Variant("Admit", hosted_hostedProtocol___AdmitParam_3310)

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
hosted_hostedProtocol_rowsAfter(hosted_hostedProtocol_rows_3618, hosted_hostedProtocol_v_3618) ==
  CASE VariantTag(hosted_hostedProtocol_v_3618) = "Admit"
      -> LET (*
        @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA60(hosted_hostedProtocol_c_3613) ==
        Append(hosted_hostedProtocol_rows_3618, hosted_hostedProtocol_c_3613)
      IN
      __QUINT_LAMBDA60((VariantGetUnsafe("Admit", hosted_hostedProtocol_v_3618)))
    [] OTHER
      -> (LET (*
        @type: ((r) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __QUINT_LAMBDA61(hosted_hostedProtocol___3616) ==
        hosted_hostedProtocol_rows_3618
      IN
      __QUINT_LAMBDA61({}))

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_sameTracker(hosted_hostedProtocol_a_3180, hosted_hostedProtocol_b_3180) ==
  (hosted_hostedProtocol_a_3180["voter"] = hosted_hostedProtocol_b_3180["voter"]
      /\ hosted_hostedProtocol_a_3180["revision"]
        = hosted_hostedProtocol_b_3180["revision"])
    /\ hosted_hostedProtocol_a_3180["ballot"]
      = hosted_hostedProtocol_b_3180["ballot"]

(*
  @type: ((Str, Int, Str) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
sound(v_2178, r_2178, b_2178) ==
  [voter |-> v_2178, revision |-> r_2178, ballot |-> b_2178, flaw |-> Sound]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_primaryUnchanged ==
  hosted_hostedProtocol_rows' := hosted_hostedProtocol_rows
    /\ hosted_hostedProtocol_evidence' := hosted_hostedProtocol_evidence
    /\ hosted_hostedProtocol_frozen' := hosted_hostedProtocol_frozen

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_archiveUnchanged ==
  hosted_hostedProtocol_archive' := hosted_hostedProtocol_archive
    /\ hosted_hostedProtocol_signed' := hosted_hostedProtocol_signed

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_historyUnchanged ==
  hosted_hostedProtocol_released' := hosted_hostedProtocol_released
    /\ hosted_hostedProtocol_checkpoint' := hosted_hostedProtocol_checkpoint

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
    /\ hosted_hostedProtocol_archive = SetAsFun({})
    /\ hosted_hostedProtocol_signed = 0
    /\ hosted_hostedProtocol_stage
      = [
        hosted_hostedProtocol_w_727 \in hosted_hostedProtocol_WORKERS |->
          hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_now = 0
    /\ hosted_hostedProtocol_reply = hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_released = {}
    /\ hosted_hostedProtocol_checkpoint = hosted_hostedProtocol_None

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => { reply: Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str), rows: Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) });
*)
hosted_hostedProtocol_submitted(hosted_hostedProtocol_held_457, hosted_hostedProtocol_kept_457,
hosted_hostedProtocol_isFrozen_457, hosted_hostedProtocol_time_457, hosted_hostedProtocol_p_457) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_old ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_held_457, hosted_hostedProtocol_p_457[
      "voter"
    ], hosted_hostedProtocol_p_457["revision"])
  IN
  LET (*
    @type: (() => Int);
  *)
  hosted_hostedProtocol_n == Len(hosted_hostedProtocol_held_457)
  IN
  LET (*
    @type: (() => { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str });
  *)
  hosted_hostedProtocol_row ==
    [slot |-> hosted_hostedProtocol_n,
      time |-> hosted_hostedProtocol_time_457,
      voter |-> hosted_hostedProtocol_p_457["voter"],
      revision |-> hosted_hostedProtocol_p_457["revision"],
      ballot |-> hosted_hostedProtocol_p_457["ballot"]]
  IN
  IF hosted_hostedProtocol_p_457["flaw"] = hosted_hostedProtocol_Unsigned
  THEN [rows |-> hosted_hostedProtocol_held_457,
    reply |-> hosted_hostedProtocol_Refused("invalid-voter-signature")]
  ELSE IF ~(hosted_hostedProtocol_p_457["voter"]
    \in hosted_hostedProtocol_VOTERS)
  THEN [rows |-> hosted_hostedProtocol_held_457,
    reply |-> hosted_hostedProtocol_Refused("unknown-key")]
  ELSE IF hosted_hostedProtocol_p_457["flaw"] = hosted_hostedProtocol_BadProof
  THEN [rows |-> hosted_hostedProtocol_held_457,
    reply |-> hosted_hostedProtocol_Refused("invalid-contest-proof")]
  ELSE IF Len((hosted_hostedProtocol_old)) > 0
  THEN IF (hosted_hostedProtocol_old)[(0 + 1)]["ballot"]
    /= hosted_hostedProtocol_p_457["ballot"]
  THEN [rows |-> hosted_hostedProtocol_held_457,
    reply |-> hosted_hostedProtocol_Refused("revision-conflict")]
  ELSE IF (hosted_hostedProtocol_old)[(0 + 1)]["slot"]
    < Len(hosted_hostedProtocol_kept_457)
  THEN [rows |-> hosted_hostedProtocol_held_457,
    reply |->
      hosted_hostedProtocol_Accepted(hosted_hostedProtocol_kept_457[
        ((hosted_hostedProtocol_old)[(0 + 1)]["slot"] + 1)
      ])]
  ELSE [rows |-> hosted_hostedProtocol_held_457,
    reply |-> hosted_hostedProtocol_Pending]
  ELSE IF (hosted_hostedProtocol_isFrozen_457
      \/ hosted_hostedProtocol_time_457 < hosted_hostedProtocol_START)
    \/ hosted_hostedProtocol_time_457 >= hosted_hostedProtocol_STOP
  THEN [rows |-> hosted_hostedProtocol_held_457,
    reply |-> hosted_hostedProtocol_Refused("outside-window")]
  ELSE IF hosted_hostedProtocol_n > 0
    /\ hosted_hostedProtocol_time_457
      < hosted_hostedProtocol_held_457[(hosted_hostedProtocol_n - 1 + 1)][
        "time"
      ]
  THEN [rows |-> hosted_hostedProtocol_held_457,
    reply |-> hosted_hostedProtocol_Refused("clock-or-size")]
  ELSE IF hosted_hostedProtocol_p_457["revision"]
    /= hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_held_457, hosted_hostedProtocol_p_457[
      "voter"
    ])
      + 1
  THEN [rows |-> hosted_hostedProtocol_held_457,
    reply |-> hosted_hostedProtocol_Refused("revision-conflict")]
  ELSE [rows |->
      Append(hosted_hostedProtocol_held_457, (hosted_hostedProtocol_row)),
    reply |-> hosted_hostedProtocol_Pending]

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
*)
hosted_hostedProtocol_looked(hosted_hostedProtocol_held_507, hosted_hostedProtocol_kept_507,
hosted_hostedProtocol_v_507) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_newest ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_held_507, hosted_hostedProtocol_v_507,
    (hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_held_507, hosted_hostedProtocol_v_507)))
  IN
  IF ~(hosted_hostedProtocol_v_507 \in hosted_hostedProtocol_VOTERS)
  THEN hosted_hostedProtocol_Refused("unknown-key")
  ELSE IF Len((hosted_hostedProtocol_newest)) = 0
  THEN hosted_hostedProtocol_NoReturn
  ELSE IF (hosted_hostedProtocol_newest)[(0 + 1)]["slot"]
    >= Len(hosted_hostedProtocol_kept_507)
  THEN hosted_hostedProtocol_Pending
  ELSE hosted_hostedProtocol_Latest(hosted_hostedProtocol_kept_507[
    ((hosted_hostedProtocol_newest)[(0 + 1)]["slot"] + 1)
  ])

(*
  @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
hosted_hostedProtocol_admit(hosted_hostedProtocol_b_3125, hosted_hostedProtocol_c_3125,
hosted_hostedProtocol_roll_3125, hosted_hostedProtocol_start_3125, hosted_hostedProtocol_stop_3125) ==
  IF hosted_hostedProtocol_b_3125["error"] /= ""
  THEN hosted_hostedProtocol_b_3125
  ELSE IF ~(hosted_hostedProtocol_start_3125
      <= hosted_hostedProtocol_c_3125["time"]
    /\ hosted_hostedProtocol_c_3125["time"] < hosted_hostedProtocol_stop_3125)
  THEN [ hosted_hostedProtocol_b_3125 EXCEPT !["error"] = "invalid-receipt" ]
  ELSE IF ~(hosted_hostedProtocol_c_3125["slot"]
      = hosted_hostedProtocol_b_3125["count"]
    /\ hosted_hostedProtocol_b_3125["lastTime"]
      <= hosted_hostedProtocol_c_3125["time"])
  THEN [ hosted_hostedProtocol_b_3125 EXCEPT !["error"] = "invalid-order" ]
  ELSE IF ~(hosted_hostedProtocol_c_3125["voter"]
    \in hosted_hostedProtocol_roll_3125)
  THEN [ hosted_hostedProtocol_b_3125 EXCEPT !["error"] = "invalid-admission" ]
  ELSE IF hosted_hostedProtocol_c_3125["revision"]
    /= hosted_hostedProtocol_nextRevision(hosted_hostedProtocol_b_3125[
      "effective"
    ], hosted_hostedProtocol_c_3125["voter"])
  THEN [ hosted_hostedProtocol_b_3125 EXCEPT !["error"] = "revision-conflict" ]
  ELSE [error |-> "",
    count |-> hosted_hostedProtocol_b_3125["count"] + 1,
    lastTime |-> hosted_hostedProtocol_c_3125["time"],
    effective |->
      LET (*
        @type: (() => (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
      *)
      __quint_var4 == hosted_hostedProtocol_b_3125["effective"]
      IN
      LET (*@type: (() => Set(Str)); *) __quint_var5 == DOMAIN __quint_var4 IN
      [
        __quint_var6 \in
          {hosted_hostedProtocol_c_3125["voter"]} \union __quint_var5 |->
          IF __quint_var6 = hosted_hostedProtocol_c_3125["voter"]
          THEN hosted_hostedProtocol_c_3125
          ELSE (__quint_var4)[__quint_var6]
      ]]

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_retried(hosted_hostedProtocol_old_3423, hosted_hostedProtocol_p_3423) ==
  IF hosted_hostedProtocol_p_3423["flaw"] = hosted_hostedProtocol_Sound
    /\ hosted_hostedProtocol_old_3423["ballot"]
      = hosted_hostedProtocol_p_3423["ballot"]
  THEN hosted_hostedProtocol_Again(hosted_hostedProtocol_old_3423)
  ELSE hosted_hostedProtocol_Refuse("revision-conflict")

(*
  @type: (() => { roll: Set(Str), start: Int, stop: Int });
*)
hosted_hostedProtocol_RULES ==
  [roll |-> hosted_hostedProtocol_VOTERS,
    start |-> hosted_hostedProtocol_START,
    stop |-> hosted_hostedProtocol_STOP]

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
      __QUINT_LAMBDA49(hosted_hostedProtocol_summary_2004) ==
        \A hosted_hostedProtocol_t_1999 \in hosted_hostedProtocol_released:
          hosted_hostedProtocol_t_1999["row"]["slot"]
              < Len(hosted_hostedProtocol_summary_2004)
            /\ hosted_hostedProtocol_summary_2004[
              (hosted_hostedProtocol_t_1999["row"]["slot"] + 1)
            ]
              = hosted_hostedProtocol_t_1999
      IN
      __QUINT_LAMBDA49((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
    [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA50(hosted_hostedProtocol___2007) == TRUE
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
  \A hosted_hostedProtocol_i_1643 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var8 == DOMAIN hosted_hostedProtocol_rows
  IN
  IF __quint_var8 = {}
  THEN {}
  ELSE (__quint_var8 \union {0}) \ {(Len(hosted_hostedProtocol_rows))}:
    hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1643 + 1)]["slot"]
      = hosted_hostedProtocol_i_1643

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_revisionsInOrder ==
  \A hosted_hostedProtocol_v_1673 \in hosted_hostedProtocol_VOTERS:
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
        __QUINT_LAMBDA57(hosted_hostedProtocol_c_1655) ==
          hosted_hostedProtocol_c_1655["voter"] = hosted_hostedProtocol_v_1673
        IN
        __QUINT_LAMBDA57(__QUINT_LAMBDA58)
        THEN Append(__quint_var9, __QUINT_LAMBDA58)
        ELSE __quint_var9
      IN
      ApaFoldSeqLeft(__QUINT_LAMBDA59, <<>>, hosted_hostedProtocol_rows))
    IN
    \A hosted_hostedProtocol_i_1670 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var10 == DOMAIN hosted_hostedProtocol_mine
    IN
    IF __quint_var10 = {}
    THEN {}
    ELSE (__quint_var10 \union {0}) \ {(Len((hosted_hostedProtocol_mine)))}:
      (hosted_hostedProtocol_mine)[(hosted_hostedProtocol_i_1670 + 1)][
        "revision"
      ]
        = hosted_hostedProtocol_i_1670 + 1

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_insideTheWindow ==
  \A hosted_hostedProtocol_i_1711 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var11 == DOMAIN hosted_hostedProtocol_rows
  IN
  IF __quint_var11 = {}
  THEN {}
  ELSE (__quint_var11 \union {0}) \ {(Len(hosted_hostedProtocol_rows))}:
    hosted_hostedProtocol_START
        <= hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1711 + 1)][
          "time"
        ]
      /\ hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1711 + 1)]["time"]
        < hosted_hostedProtocol_STOP
      /\ (hosted_hostedProtocol_i_1711 = 0
        \/ hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1711 - 1 + 1)][
          "time"
        ]
          <= hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1711 + 1)][
            "time"
          ])

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_evidenceIsArchived ==
  \A hosted_hostedProtocol_i_1794 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var12 == DOMAIN hosted_hostedProtocol_evidence
  IN
  IF __quint_var12 = {}
  THEN {}
  ELSE (__quint_var12 \union {0}) \ {(Len(hosted_hostedProtocol_evidence))}:
    hosted_hostedProtocol_i_1794 \in DOMAIN hosted_hostedProtocol_archive
      /\ hosted_hostedProtocol_archive[hosted_hostedProtocol_i_1794]
        = hosted_hostedProtocol_evidence[(hosted_hostedProtocol_i_1794 + 1)]
      /\ hosted_hostedProtocol_evidence[(hosted_hostedProtocol_i_1794 + 1)][
        "row"
      ]
        = hosted_hostedProtocol_rows[(hosted_hostedProtocol_i_1794 + 1)]

(*
  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str });
*)
hosted_hostedProtocol_packetOf(hosted_hostedProtocol_c_3398) ==
  [voter |-> hosted_hostedProtocol_c_3398["voter"],
    revision |-> hosted_hostedProtocol_c_3398["revision"],
    ballot |-> hosted_hostedProtocol_c_3398["ballot"],
    flaw |-> hosted_hostedProtocol_Sound]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_oneReceiptPerSlot ==
  \A hosted_hostedProtocol_a_1892 \in hosted_hostedProtocol_released:
    \A hosted_hostedProtocol_b_1890 \in hosted_hostedProtocol_released:
      hosted_hostedProtocol_a_1892["row"]["slot"]
        = hosted_hostedProtocol_b_1890["row"]["slot"]
        => hosted_hostedProtocol_a_1892 = hosted_hostedProtocol_b_1890

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Str);
*)
hosted_hostedProtocol_receiptStatus(hosted_hostedProtocol_rows_3233, hosted_hostedProtocol_b_3233,
hosted_hostedProtocol_t_3233) ==
  IF hosted_hostedProtocol_t_3233["slot"]
    >= hosted_hostedProtocol_b_3233["count"]
  THEN "outside-close"
  ELSE IF ~(hosted_hostedProtocol_rows_3233[
      (hosted_hostedProtocol_t_3233["slot"] + 1)
    ][
      "time"
    ]
      = hosted_hostedProtocol_t_3233["time"]
    /\ hosted_hostedProtocol_sameTracker(hosted_hostedProtocol_rows_3233[
      (hosted_hostedProtocol_t_3233["slot"] + 1)
    ], hosted_hostedProtocol_t_3233))
  THEN "slot-conflict"
  ELSE IF hosted_hostedProtocol_sameTracker(hosted_hostedProtocol_b_3233[
    "effective"
  ][
    hosted_hostedProtocol_t_3233["voter"]
  ], hosted_hostedProtocol_t_3233)
  THEN "counted"
  ELSE "superseded"

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_fetch(hosted_hostedProtocol_w_860) ==
  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_860]
      = hosted_hostedProtocol_Idle
    /\ Len(hosted_hostedProtocol_evidence) < Len(hosted_hostedProtocol_rows)
    /\ ~hosted_hostedProtocol_frozen
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_860] =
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
hosted_hostedProtocol_probe(hosted_hostedProtocol_w_924) ==
  hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_924] =
            CASE VariantTag(hosted_hostedProtocol_stage[
                hosted_hostedProtocol_w_924
              ])
                = "Fetched"
                -> LET (*
                  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA0(hosted_hostedProtocol_row_894) ==
                  IF hosted_hostedProtocol_row_894["slot"]
                    \in DOMAIN hosted_hostedProtocol_archive
                  THEN hosted_hostedProtocol_Retained([row |->
                      hosted_hostedProtocol_row_894,
                    object |->
                      hosted_hostedProtocol_archive[
                        hosted_hostedProtocol_row_894["slot"]
                      ]])
                  ELSE hosted_hostedProtocol_Missing(hosted_hostedProtocol_row_894)
                IN
                __QUINT_LAMBDA0((VariantGetUnsafe("Fetched", hosted_hostedProtocol_stage[
                  hosted_hostedProtocol_w_924
                ])))
              [] OTHER
                -> (LET (*
                  @type: ((b) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA1(hosted_hostedProtocol___897) ==
                  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_924]
                IN
                __QUINT_LAMBDA1({}))
      ]
    /\ (CASE VariantTag(hosted_hostedProtocol_stage[hosted_hostedProtocol_w_924])
        = "Fetched"
        -> LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA2(hosted_hostedProtocol___909) == TRUE
        IN
        __QUINT_LAMBDA2((VariantGetUnsafe("Fetched", hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_924
        ])))
      [] OTHER
        -> (LET (*
          @type: ((a) => Bool);
        *)
        __QUINT_LAMBDA3(hosted_hostedProtocol___912) == FALSE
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
hosted_hostedProtocol_write(hosted_hostedProtocol_w_1014, hosted_hostedProtocol_heard_1014) ==
  hosted_hostedProtocol_signed < hosted_hostedProtocol_MAX_SIGNATURES
    /\ (CASE VariantTag(hosted_hostedProtocol_stage[
        hosted_hostedProtocol_w_1014
      ])
        = "Missing"
        -> LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA4(hosted_hostedProtocol___941) == TRUE
        IN
        __QUINT_LAMBDA4((VariantGetUnsafe("Missing", hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1014
        ])))
      [] OTHER
        -> (LET (*
          @type: ((c) => Bool);
        *)
        __QUINT_LAMBDA5(hosted_hostedProtocol___944) == FALSE
        IN
        __QUINT_LAMBDA5({})))
    /\ hosted_hostedProtocol_archive'
      := (CASE VariantTag(hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1014
        ])
          = "Missing"
          -> LET (*
            @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => (Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA6(hosted_hostedProtocol_row_970) ==
            IF hosted_hostedProtocol_row_970["slot"]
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
                {hosted_hostedProtocol_row_970["slot"]} \union __quint_var1 |->
                IF __quint_var2 = hosted_hostedProtocol_row_970["slot"]
                THEN [row |-> hosted_hostedProtocol_row_970,
                  salt |-> hosted_hostedProtocol_signed]
                ELSE (__quint_var0)[__quint_var2]
            ]
          IN
          __QUINT_LAMBDA6((VariantGetUnsafe("Missing", hosted_hostedProtocol_stage[
            hosted_hostedProtocol_w_1014
          ])))
        [] OTHER
          -> (LET (*
            @type: ((d) => (Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA7(hosted_hostedProtocol___973) ==
            hosted_hostedProtocol_archive
          IN
          __QUINT_LAMBDA7({})))
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1014] =
            CASE VariantTag(hosted_hostedProtocol_stage[
                hosted_hostedProtocol_w_1014
              ])
                = "Missing"
                -> LET (*
                  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA8(hosted_hostedProtocol_row_992) ==
                  IF hosted_hostedProtocol_heard_1014
                  THEN hosted_hostedProtocol_Created(hosted_hostedProtocol_row_992)
                  ELSE hosted_hostedProtocol_Idle
                IN
                __QUINT_LAMBDA8((VariantGetUnsafe("Missing", hosted_hostedProtocol_stage[
                  hosted_hostedProtocol_w_1014
                ])))
              [] OTHER
                -> (LET (*
                  @type: ((e) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA9(hosted_hostedProtocol___995) ==
                  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1014]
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
hosted_hostedProtocol_readBack(hosted_hostedProtocol_w_1097) ==
  (CASE VariantTag(hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1097])
        = "Created"
        -> LET (*
          @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Bool);
        *)
        __QUINT_LAMBDA10(hosted_hostedProtocol___1026) == TRUE
        IN
        __QUINT_LAMBDA10((VariantGetUnsafe("Created", hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1097
        ])))
      [] OTHER
        -> (LET (*
          @type: ((f) => Bool);
        *)
        __QUINT_LAMBDA11(hosted_hostedProtocol___1029) == FALSE
        IN
        __QUINT_LAMBDA11({})))
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1097] =
            CASE VariantTag(hosted_hostedProtocol_stage[
                hosted_hostedProtocol_w_1097
              ])
                = "Created"
                -> LET (*
                  @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA12(hosted_hostedProtocol_row_1059) ==
                  IF hosted_hostedProtocol_row_1059["slot"]
                    \in DOMAIN hosted_hostedProtocol_archive
                  THEN hosted_hostedProtocol_Retained([row |->
                      hosted_hostedProtocol_row_1059,
                    object |->
                      hosted_hostedProtocol_archive[
                        hosted_hostedProtocol_row_1059["slot"]
                      ]])
                  ELSE hosted_hostedProtocol_Idle
                IN
                __QUINT_LAMBDA12((VariantGetUnsafe("Created", hosted_hostedProtocol_stage[
                  hosted_hostedProtocol_w_1097
                ])))
              [] OTHER
                -> (LET (*
                  @type: ((g) => Created({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Fetched({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Idle({ tag: Str }) | Missing({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Retained({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }));
                *)
                __QUINT_LAMBDA13(hosted_hostedProtocol___1062) ==
                  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1097]
                IN
                __QUINT_LAMBDA13({}))
      ]
    /\ hosted_hostedProtocol_reply'
      := (CASE VariantTag(hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1097
        ])
          = "Created"
          -> LET (*
            @type: (({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA14(hosted_hostedProtocol_row_1083) ==
            IF hosted_hostedProtocol_row_1083["slot"]
              \in DOMAIN hosted_hostedProtocol_archive
            THEN hosted_hostedProtocol_Quiet
            ELSE hosted_hostedProtocol_Refused("missing-archive")
          IN
          __QUINT_LAMBDA14((VariantGetUnsafe("Created", hosted_hostedProtocol_stage[
            hosted_hostedProtocol_w_1097
          ])))
        [] OTHER
          -> (LET (*
            @type: ((h) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA15(hosted_hostedProtocol___1086) ==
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
hosted_hostedProtocol_confirm(hosted_hostedProtocol_w_1260) ==
  LET (*
    @type: (() => Str);
  *)
  hosted_hostedProtocol_code ==
    hosted_hostedProtocol_confirmRefusal(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1260])
  IN
  hosted_hostedProtocol_code /= "not-retained"
    /\ hosted_hostedProtocol_evidence'
      := (CASE VariantTag(hosted_hostedProtocol_stage[
          hosted_hostedProtocol_w_1260
        ])
          = "Retained"
          -> LET (*
            @type: (({ object: { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }, row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str } }) => Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA18(hosted_hostedProtocol_got_1225) ==
            IF hosted_hostedProtocol_code = ""
              /\ hosted_hostedProtocol_got_1225["row"]["slot"]
                = Len(hosted_hostedProtocol_evidence)
            THEN Append(hosted_hostedProtocol_evidence, hosted_hostedProtocol_got_1225[
              "object"
            ])
            ELSE hosted_hostedProtocol_evidence
          IN
          __QUINT_LAMBDA18((VariantGetUnsafe("Retained", hosted_hostedProtocol_stage[
            hosted_hostedProtocol_w_1260
          ])))
        [] OTHER
          -> (LET (*
            @type: ((j) => Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }));
          *)
          __QUINT_LAMBDA19(hosted_hostedProtocol___1228) ==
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
          ![hosted_hostedProtocol_w_1260] = hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_rows' := hosted_hostedProtocol_rows
    /\ hosted_hostedProtocol_frozen' := hosted_hostedProtocol_frozen
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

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
  @type: (({ ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Bool);
*)
hosted_hostedProtocol_submit(hosted_hostedProtocol_p_791) ==
  LET (*
    @type: (() => { reply: Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str), rows: Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) });
  *)
  hosted_hostedProtocol_done ==
    hosted_hostedProtocol_submitted(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_frozen, hosted_hostedProtocol_now, hosted_hostedProtocol_p_791)
  IN
  hosted_hostedProtocol_rows' := (hosted_hostedProtocol_done)["rows"]
    /\ hosted_hostedProtocol_reply' := (hosted_hostedProtocol_done)["reply"]
    /\ hosted_hostedProtocol_released'
      := hosted_hostedProtocol_released
        \union hosted_hostedProtocol_tickets((hosted_hostedProtocol_done)[
          "reply"
        ])
    /\ hosted_hostedProtocol_evidence' := hosted_hostedProtocol_evidence
    /\ hosted_hostedProtocol_frozen' := hosted_hostedProtocol_frozen
    /\ hosted_hostedProtocol_checkpoint' := hosted_hostedProtocol_checkpoint
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_lookup(hosted_hostedProtocol_v_823) ==
  LET (*
    @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
  *)
  hosted_hostedProtocol_found ==
    hosted_hostedProtocol_looked(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_v_823)
  IN
  hosted_hostedProtocol_reply' := hosted_hostedProtocol_found
    /\ hosted_hostedProtocol_released'
      := hosted_hostedProtocol_released
        \union hosted_hostedProtocol_tickets((hosted_hostedProtocol_found))
    /\ hosted_hostedProtocol_checkpoint' := hosted_hostedProtocol_checkpoint
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_stage' := hosted_hostedProtocol_stage
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Str) => Bool);
*)
hosted_hostedProtocol_crash(hosted_hostedProtocol_w_1286) ==
  hosted_hostedProtocol_stage[hosted_hostedProtocol_w_1286]
      /= hosted_hostedProtocol_Idle
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_stage EXCEPT
          ![hosted_hostedProtocol_w_1286] = hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_primaryUnchanged
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Set(Str), Int, Int) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
*)
hosted_hostedProtocol_replay(hosted_hostedProtocol_rows_3150, hosted_hostedProtocol_roll_3150,
hosted_hostedProtocol_start_3150, hosted_hostedProtocol_stop_3150) ==
  (LET (*
    @type: (({ count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int }, { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
  *)
  __QUINT_LAMBDA27(hosted_hostedProtocol_b_3148, hosted_hostedProtocol_c_3148) ==
    hosted_hostedProtocol_admit(hosted_hostedProtocol_b_3148, hosted_hostedProtocol_c_3148,
    hosted_hostedProtocol_roll_3150, hosted_hostedProtocol_start_3150, hosted_hostedProtocol_stop_3150)
  IN
  ApaFoldSeqLeft(__QUINT_LAMBDA27, (hosted_hostedProtocol_emptyBoard), hosted_hostedProtocol_rows_3150))

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_precheck(hosted_hostedProtocol_rules_3487, hosted_hostedProtocol_rows_3487,
hosted_hostedProtocol_p_3487) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_old ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_rows_3487, hosted_hostedProtocol_p_3487[
      "voter"
    ], hosted_hostedProtocol_p_3487["revision"])
  IN
  IF ~(hosted_hostedProtocol_p_3487["voter"]
    \in hosted_hostedProtocol_rules_3487["roll"])
  THEN hosted_hostedProtocol_Refuse("unknown-key")
  ELSE IF hosted_hostedProtocol_p_3487["flaw"] = hosted_hostedProtocol_Unsigned
  THEN hosted_hostedProtocol_Refuse("invalid-voter-signature")
  ELSE IF Len((hosted_hostedProtocol_old)) > 0
  THEN hosted_hostedProtocol_retried((hosted_hostedProtocol_old)[(0 + 1)], hosted_hostedProtocol_p_3487)
  ELSE IF hosted_hostedProtocol_p_3487["revision"]
    /= hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_rows_3487, hosted_hostedProtocol_p_3487[
      "voter"
    ])
      + 1
  THEN hosted_hostedProtocol_Refuse("revision-conflict")
  ELSE hosted_hostedProtocol_Verify

(*
  @type: (({ roll: Set(Str), start: Int, stop: Int }, Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
*)
hosted_hostedProtocol_transact(hosted_hostedProtocol_rules_3597, hosted_hostedProtocol_rows_3597,
hosted_hostedProtocol_isFrozen_3597, hosted_hostedProtocol_time_3597, hosted_hostedProtocol_p_3597) ==
  LET (*
    @type: (() => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
  *)
  hosted_hostedProtocol_old ==
    hosted_hostedProtocol_stored(hosted_hostedProtocol_rows_3597, hosted_hostedProtocol_p_3597[
      "voter"
    ], hosted_hostedProtocol_p_3597["revision"])
  IN
  LET (*
    @type: (() => Int);
  *)
  hosted_hostedProtocol_n == Len(hosted_hostedProtocol_rows_3597)
  IN
  IF hosted_hostedProtocol_p_3597["flaw"] = hosted_hostedProtocol_BadProof
  THEN hosted_hostedProtocol_Refuse("invalid-contest-proof")
  ELSE IF Len((hosted_hostedProtocol_old)) > 0
  THEN hosted_hostedProtocol_retried((hosted_hostedProtocol_old)[(0 + 1)], hosted_hostedProtocol_p_3597)
  ELSE IF (hosted_hostedProtocol_isFrozen_3597
      \/ hosted_hostedProtocol_time_3597
        < hosted_hostedProtocol_rules_3597["start"])
    \/ hosted_hostedProtocol_time_3597
      >= hosted_hostedProtocol_rules_3597["stop"]
  THEN hosted_hostedProtocol_Refuse("outside-window")
  ELSE IF hosted_hostedProtocol_n > 0
    /\ hosted_hostedProtocol_time_3597
      < hosted_hostedProtocol_rows_3597[(hosted_hostedProtocol_n - 1 + 1)][
        "time"
      ]
  THEN hosted_hostedProtocol_Refuse("invalid-clock-or-size")
  ELSE IF hosted_hostedProtocol_p_3597["revision"]
    /= hosted_hostedProtocol_latestRevision(hosted_hostedProtocol_rows_3597, hosted_hostedProtocol_p_3597[
      "voter"
    ])
      + 1
  THEN hosted_hostedProtocol_Refuse("revision-conflict")
  ELSE hosted_hostedProtocol_Admit([slot |-> hosted_hostedProtocol_n,
    time |-> hosted_hostedProtocol_time_3597,
    voter |-> hosted_hostedProtocol_p_3597["voter"],
    revision |-> hosted_hostedProtocol_p_3597["revision"],
    ballot |-> hosted_hostedProtocol_p_3597["ballot"]])

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Str);
*)
hosted_hostedProtocol_hostedCode(hosted_hostedProtocol_held_2111, hosted_hostedProtocol_kept_2111,
hosted_hostedProtocol_isFrozen_2111, hosted_hostedProtocol_time_2111, hosted_hostedProtocol_p_2111) ==
  CASE VariantTag((hosted_hostedProtocol_submitted(hosted_hostedProtocol_held_2111,
    hosted_hostedProtocol_kept_2111, hosted_hostedProtocol_isFrozen_2111, hosted_hostedProtocol_time_2111,
    hosted_hostedProtocol_p_2111))[
      "reply"
    ])
      = "Refused"
      -> LET (*
        @type: ((Str) => Str);
      *)
      __QUINT_LAMBDA47(hosted_hostedProtocol_code_2106) ==
        hosted_hostedProtocol_code_2106
      IN
      __QUINT_LAMBDA47((VariantGetUnsafe("Refused", (hosted_hostedProtocol_submitted(hosted_hostedProtocol_held_2111,
      hosted_hostedProtocol_kept_2111, hosted_hostedProtocol_isFrozen_2111, hosted_hostedProtocol_time_2111,
      hosted_hostedProtocol_p_2111))[
        "reply"
      ])))
    [] OTHER
      -> (LET (*
        @type: ((p) => Str);
      *)
      __QUINT_LAMBDA48(hosted_hostedProtocol___2109) == ""
      IN
      __QUINT_LAMBDA48({}))

(*
  @type: ((Int, Int) => Bool);
*)
hosted_hostedProtocol_primaryRollback(hosted_hostedProtocol_keep_1488, hosted_hostedProtocol_kept_1488) ==
  hosted_hostedProtocol_keep_1488 < Len(hosted_hostedProtocol_rows)
    /\ hosted_hostedProtocol_kept_1488 <= hosted_hostedProtocol_keep_1488
    /\ hosted_hostedProtocol_kept_1488 <= Len(hosted_hostedProtocol_evidence)
    /\ hosted_hostedProtocol_rows'
      := SubSeq(hosted_hostedProtocol_rows, (0 + 1), hosted_hostedProtocol_keep_1488)
    /\ hosted_hostedProtocol_evidence'
      := SubSeq(hosted_hostedProtocol_evidence, (0 + 1), hosted_hostedProtocol_kept_1488)
    /\ hosted_hostedProtocol_frozen' := FALSE
    /\ hosted_hostedProtocol_stage'
      := [
        hosted_hostedProtocol_w_1475 \in hosted_hostedProtocol_WORKERS |->
          hosted_hostedProtocol_Idle
      ]
    /\ hosted_hostedProtocol_reply' := hosted_hostedProtocol_Quiet
    /\ hosted_hostedProtocol_archiveUnchanged
    /\ hosted_hostedProtocol_historyUnchanged
    /\ hosted_hostedProtocol_now' := hosted_hostedProtocol_now

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_releasedIsRetained ==
  \A hosted_hostedProtocol_t_1839 \in hosted_hostedProtocol_released:
    hosted_hostedProtocol_t_1839["row"]["slot"] < hosted_hostedProtocol_retained
      /\ hosted_hostedProtocol_evidence[
        (hosted_hostedProtocol_t_1839["row"]["slot"] + 1)
      ]
        = hosted_hostedProtocol_t_1839

(*
  @type: ((Int) => Bool);
*)
hosted_hostedProtocol_archiveLoss(hosted_hostedProtocol_slot_1525) ==
  hosted_hostedProtocol_slot_1525 \in DOMAIN hosted_hostedProtocol_archive
    /\ hosted_hostedProtocol_archive'
      := [
        hosted_hostedProtocol_k_1506 \in
          DOMAIN hosted_hostedProtocol_archive
            \ {hosted_hostedProtocol_slot_1525} |->
          hosted_hostedProtocol_archive[hosted_hostedProtocol_k_1506]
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
      hosted_hostedProtocol_quintTupledLambdaParam203_216[3]
    IN
    LET (*
      @type: (() => Int);
    *)
    hosted_hostedProtocol_r ==
      hosted_hostedProtocol_quintTupledLambdaParam203_216[2]
    IN
    LET (*
      @type: (() => Str);
    *)
    hosted_hostedProtocol_v ==
      hosted_hostedProtocol_quintTupledLambdaParam203_216[1]
    IN
    [voter |-> hosted_hostedProtocol_v,
      revision |-> hosted_hostedProtocol_r,
      ballot |-> hosted_hostedProtocol_b,
      flaw |-> hosted_hostedProtocol_Sound]):
      hosted_hostedProtocol_quintTupledLambdaParam203_216 \in
        hosted_hostedProtocol_SIGNERS
          \X (1 .. hosted_hostedProtocol_MAX_REVISION)
          \X hosted_hostedProtocol_BALLOTS
  }
    \union {
      (LET (*
        @type: (() => BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }));
      *)
      hosted_hostedProtocol_f ==
        hosted_hostedProtocol_quintTupledLambdaParam240_257[4]
      IN
      LET (*
        @type: (() => Str);
      *)
      hosted_hostedProtocol_b ==
        hosted_hostedProtocol_quintTupledLambdaParam240_257[3]
      IN
      LET (*
        @type: (() => Int);
      *)
      hosted_hostedProtocol_r ==
        hosted_hostedProtocol_quintTupledLambdaParam240_257[2]
      IN
      LET (*
        @type: (() => Str);
      *)
      hosted_hostedProtocol_v ==
        hosted_hostedProtocol_quintTupledLambdaParam240_257[1]
      IN
      [voter |-> hosted_hostedProtocol_v,
        revision |-> hosted_hostedProtocol_r,
        ballot |-> hosted_hostedProtocol_b,
        flaw |-> hosted_hostedProtocol_f]):
        hosted_hostedProtocol_quintTupledLambdaParam240_257 \in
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
  \A hosted_hostedProtocol_s_1817 \in DOMAIN hosted_hostedProtocol_archive:
    hosted_hostedProtocol_s_1817 <= hosted_hostedProtocol_retained
      /\ hosted_hostedProtocol_s_1817 < Len(hosted_hostedProtocol_rows)
      /\ hosted_hostedProtocol_archive[hosted_hostedProtocol_s_1817]["row"]
        = hosted_hostedProtocol_rows[(hosted_hostedProtocol_s_1817 + 1)]

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_pendingIsNotAccepted ==
  \A hosted_hostedProtocol_i_1868 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var13 == DOMAIN hosted_hostedProtocol_rows
  IN
  IF __quint_var13 = {}
  THEN {}
  ELSE (__quint_var13 \union {0}) \ {(Len(hosted_hostedProtocol_rows))}:
    hosted_hostedProtocol_submitted(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_frozen, hosted_hostedProtocol_now, (hosted_hostedProtocol_packetOf(hosted_hostedProtocol_rows[
      (hosted_hostedProtocol_i_1868 + 1)
    ])))
      = [rows |-> hosted_hostedProtocol_rows,
        reply |->
          IF hosted_hostedProtocol_i_1868 < hosted_hostedProtocol_retained
          THEN hosted_hostedProtocol_Accepted(hosted_hostedProtocol_evidence[
            (hosted_hostedProtocol_i_1868 + 1)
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
  @type: (((Int -> { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }), Int, None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }))) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
*)
hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_626, hosted_hostedProtocol_count_626,
hosted_hostedProtocol_expected_626) ==
  LET (*
    @type: (() => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
  *)
  hosted_hostedProtocol_read ==
    (LET (*
      @type: ((Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })), Int) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
    *)
    __QUINT_LAMBDA33(hosted_hostedProtocol_sofar_576, hosted_hostedProtocol_i_576) ==
      CASE VariantTag(hosted_hostedProtocol_sofar_576) = "Failed"
          -> LET (*
            @type: ((Str) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA29(hosted_hostedProtocol_code_571) ==
            hosted_hostedProtocol_Failed(hosted_hostedProtocol_code_571)
          IN
          __QUINT_LAMBDA29((VariantGetUnsafe("Failed", hosted_hostedProtocol_sofar_576)))
        [] VariantTag(hosted_hostedProtocol_sofar_576) = "Whole"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA32(hosted_hostedProtocol_board_574) ==
            IF ~(hosted_hostedProtocol_i_576
              \in DOMAIN hosted_hostedProtocol_store_626)
            THEN hosted_hostedProtocol_Failed("invalid-archive-row")
            ELSE CASE VariantTag(hosted_hostedProtocol_expected_626) = "Some"
                -> LET (*
                  @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
                *)
                __QUINT_LAMBDA30(hosted_hostedProtocol_e_563) ==
                  IF hosted_hostedProtocol_store_626[
                    hosted_hostedProtocol_i_576
                  ]
                    /= hosted_hostedProtocol_e_563[
                      (hosted_hostedProtocol_i_576 + 1)
                    ]
                  THEN hosted_hostedProtocol_Failed("archive-mismatch")
                  ELSE hosted_hostedProtocol_Whole((Append(hosted_hostedProtocol_board_574,
                  hosted_hostedProtocol_store_626[hosted_hostedProtocol_i_576])))
                IN
                __QUINT_LAMBDA30((VariantGetUnsafe("Some", hosted_hostedProtocol_expected_626)))
              [] VariantTag(hosted_hostedProtocol_expected_626) = "None"
                -> LET (*
                  @type: (({ tag: Str }) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
                *)
                __QUINT_LAMBDA31(hosted_hostedProtocol___566) ==
                  hosted_hostedProtocol_Whole((Append(hosted_hostedProtocol_board_574,
                  hosted_hostedProtocol_store_626[hosted_hostedProtocol_i_576])))
                IN
                __QUINT_LAMBDA31((VariantGetUnsafe("None", hosted_hostedProtocol_expected_626)))
          IN
          __QUINT_LAMBDA32((VariantGetUnsafe("Whole", hosted_hostedProtocol_sofar_576)))
    IN
    ApaFoldSeqLeft(__QUINT_LAMBDA33, (hosted_hostedProtocol_Whole(<<>>)), ((LET (*
      @type: ((Int) => Int);
    *)
    __QUINT_LAMBDA28(__quint_var7) == (0 + __quint_var7) - 1
    IN
    MkSeq((hosted_hostedProtocol_count_626 - 0), __QUINT_LAMBDA28)))))
  IN
  CASE VariantTag((hosted_hostedProtocol_read)) = "Failed"
      -> LET (*
        @type: ((Str) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
      *)
      __QUINT_LAMBDA34(hosted_hostedProtocol_code_620) ==
        hosted_hostedProtocol_Failed(hosted_hostedProtocol_code_620)
      IN
      __QUINT_LAMBDA34((VariantGetUnsafe("Failed", (hosted_hostedProtocol_read))))
    [] VariantTag((hosted_hostedProtocol_read)) = "Whole"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Failed(Str) | Whole(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
      *)
      __QUINT_LAMBDA36(hosted_hostedProtocol_board_623) ==
        IF hosted_hostedProtocol_count_626
          \in DOMAIN hosted_hostedProtocol_store_626
        THEN hosted_hostedProtocol_Failed("stale-primary")
        ELSE LET (*
          @type: (() => { count: Int, effective: (Str -> { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), error: Str, lastTime: Int });
        *)
        hosted_hostedProtocol_checked ==
          hosted_hostedProtocol_replay(((LET (*
            @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), { row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) => Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }));
          *)
          __QUINT_LAMBDA35(hosted_hostedProtocol_l_597, hosted_hostedProtocol_t_597) ==
            Append(hosted_hostedProtocol_l_597, hosted_hostedProtocol_t_597[
              "row"
            ])
          IN
          ApaFoldSeqLeft(__QUINT_LAMBDA35, <<>>, hosted_hostedProtocol_board_623))),
          (hosted_hostedProtocol_VOTERS), (hosted_hostedProtocol_START), (hosted_hostedProtocol_STOP))
        IN
        IF (hosted_hostedProtocol_checked)["error"] /= ""
        THEN hosted_hostedProtocol_Failed((hosted_hostedProtocol_checked)[
          "error"
        ])
        ELSE hosted_hostedProtocol_Whole(hosted_hostedProtocol_board_623)
      IN
      __QUINT_LAMBDA36((VariantGetUnsafe("Whole", (hosted_hostedProtocol_read))))

(*
  @type: ((Seq({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }), Bool, Int, { ballot: Str, flaw: BadProof({ tag: Str }) | Sound({ tag: Str }) | Unsigned({ tag: Str }), revision: Int, voter: Str }) => Str);
*)
hosted_hostedProtocol_localCode(hosted_hostedProtocol_held_2079, hosted_hostedProtocol_isFrozen_2079,
hosted_hostedProtocol_time_2079, hosted_hostedProtocol_p_2079) ==
  LET (*
    @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
  *)
  hosted_hostedProtocol_first ==
    hosted_hostedProtocol_precheck((hosted_hostedProtocol_RULES), hosted_hostedProtocol_held_2079,
    hosted_hostedProtocol_p_2079)
  IN
  CASE VariantTag((IF hosted_hostedProtocol_first = hosted_hostedProtocol_Verify
    THEN hosted_hostedProtocol_transact((hosted_hostedProtocol_RULES), hosted_hostedProtocol_held_2079,
    hosted_hostedProtocol_isFrozen_2079, hosted_hostedProtocol_time_2079, hosted_hostedProtocol_p_2079)
    ELSE hosted_hostedProtocol_first))
      = "Refuse"
      -> LET (*
        @type: ((Str) => Str);
      *)
      __QUINT_LAMBDA45(hosted_hostedProtocol_code_2073) ==
        IF hosted_hostedProtocol_code_2073 = "invalid-clock-or-size"
        THEN "clock-or-size"
        ELSE hosted_hostedProtocol_code_2073
      IN
      __QUINT_LAMBDA45((VariantGetUnsafe("Refuse", (IF hosted_hostedProtocol_first
        = hosted_hostedProtocol_Verify
      THEN hosted_hostedProtocol_transact((hosted_hostedProtocol_RULES), hosted_hostedProtocol_held_2079,
      hosted_hostedProtocol_isFrozen_2079, hosted_hostedProtocol_time_2079, hosted_hostedProtocol_p_2079)
      ELSE hosted_hostedProtocol_first))))
    [] OTHER
      -> (LET (*
        @type: ((o) => Str);
      *)
      __QUINT_LAMBDA46(hosted_hostedProtocol___2076) == ""
      IN
      __QUINT_LAMBDA46({}))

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
  \A hosted_hostedProtocol_p_1767 \in hosted_hostedProtocol_PACKETS:
    LET (*
      @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
    *)
    hosted_hostedProtocol_first ==
      hosted_hostedProtocol_precheck((hosted_hostedProtocol_RULES), hosted_hostedProtocol_rows,
      hosted_hostedProtocol_p_1767)
    IN
    LET (*
      @type: (() => Admit({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Again({ ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }) | Refuse(Str) | Verify({ tag: Str }));
    *)
    hosted_hostedProtocol_local ==
      IF hosted_hostedProtocol_first = hosted_hostedProtocol_Verify
      THEN hosted_hostedProtocol_transact((hosted_hostedProtocol_RULES), hosted_hostedProtocol_rows,
      hosted_hostedProtocol_frozen, hosted_hostedProtocol_now, hosted_hostedProtocol_p_1767)
      ELSE hosted_hostedProtocol_first
    IN
    (hosted_hostedProtocol_submitted(hosted_hostedProtocol_rows, hosted_hostedProtocol_evidence,
    hosted_hostedProtocol_frozen, hosted_hostedProtocol_now, hosted_hostedProtocol_p_1767))[
      "rows"
    ]
      = hosted_hostedProtocol_rowsAfter(hosted_hostedProtocol_rows, (hosted_hostedProtocol_local))

(*
  @type: (() => Bool);
*)
hosted_hostedProtocol_receiptsVerify ==
  \A hosted_hostedProtocol_t_1911 \in hosted_hostedProtocol_released:
    hosted_hostedProtocol_receiptStatus((hosted_hostedProtocol_acknowledged), (hosted_hostedProtocol_replay((hosted_hostedProtocol_acknowledged),
    (hosted_hostedProtocol_VOTERS), (hosted_hostedProtocol_START), (hosted_hostedProtocol_STOP))),
    hosted_hostedProtocol_t_1911["row"])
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
    /\ hosted_hostedProtocol_reply'
      := (IF hosted_hostedProtocol_now < hosted_hostedProtocol_STOP
      THEN hosted_hostedProtocol_Refused("still-open")
      ELSE IF ~hosted_hostedProtocol_settled
      THEN hosted_hostedProtocol_Refused("archive-pending")
      ELSE CASE VariantTag((hosted_hostedProtocol_built)) = "Failed"
          -> LET (*
            @type: ((Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA37(hosted_hostedProtocol_code_1345) ==
            hosted_hostedProtocol_Refused(hosted_hostedProtocol_code_1345)
          IN
          __QUINT_LAMBDA37((VariantGetUnsafe("Failed", (hosted_hostedProtocol_built))))
        [] VariantTag((hosted_hostedProtocol_built)) = "Whole"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA38(hosted_hostedProtocol_board_1348) ==
            hosted_hostedProtocol_Exported(hosted_hostedProtocol_board_1348)
          IN
          __QUINT_LAMBDA38((VariantGetUnsafe("Whole", (hosted_hostedProtocol_built)))))
    /\ hosted_hostedProtocol_checkpoint'
      := (IF hosted_hostedProtocol_settled
        /\ hosted_hostedProtocol_checkpoint = hosted_hostedProtocol_None
      THEN CASE VariantTag((hosted_hostedProtocol_built)) = "Failed"
          -> LET (*
            @type: ((Str) => None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA39(hosted_hostedProtocol___1365) ==
            hosted_hostedProtocol_None
          IN
          __QUINT_LAMBDA39((VariantGetUnsafe("Failed", (hosted_hostedProtocol_built))))
        [] VariantTag((hosted_hostedProtocol_built)) = "Whole"
          -> LET (*
            @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => None({ tag: Str }) | Some(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })));
          *)
          __QUINT_LAMBDA40(hosted_hostedProtocol_board_1368) ==
            hosted_hostedProtocol_Some(hosted_hostedProtocol_board_1368)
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
hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_store_658, hosted_hostedProtocol_summary_658) ==
  CASE VariantTag((hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_658,
    (Len(hosted_hostedProtocol_summary_658)), (hosted_hostedProtocol_None))))
      = "Failed"
      -> LET (*
        @type: ((Str) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
      *)
      __QUINT_LAMBDA41(hosted_hostedProtocol_code_653) ==
        hosted_hostedProtocol_Refused(hosted_hostedProtocol_code_653)
      IN
      __QUINT_LAMBDA41((VariantGetUnsafe("Failed", (hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_658,
      (Len(hosted_hostedProtocol_summary_658)), (hosted_hostedProtocol_None))))))
    [] VariantTag((hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_658,
    (Len(hosted_hostedProtocol_summary_658)), (hosted_hostedProtocol_None))))
      = "Whole"
      -> LET (*
        @type: ((Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
      *)
      __QUINT_LAMBDA42(hosted_hostedProtocol_board_656) ==
        IF hosted_hostedProtocol_board_656 = hosted_hostedProtocol_summary_658
        THEN hosted_hostedProtocol_Recovered(hosted_hostedProtocol_board_656)
        ELSE hosted_hostedProtocol_Refused("recovery-mismatch")
      IN
      __QUINT_LAMBDA42((VariantGetUnsafe("Whole", (hosted_hostedProtocol_reconstruct(hosted_hostedProtocol_store_658,
      (Len(hosted_hostedProtocol_summary_658)), (hosted_hostedProtocol_None))))))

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
          __QUINT_LAMBDA43(hosted_hostedProtocol_summary_1404) ==
            hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_archive, hosted_hostedProtocol_summary_1404)
          IN
          __QUINT_LAMBDA43((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
        [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
          -> LET (*
            @type: (({ tag: Str }) => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
          *)
          __QUINT_LAMBDA44(hosted_hostedProtocol___1407) ==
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
      __QUINT_LAMBDA51(hosted_hostedProtocol_summary_1942) ==
        hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_archive, hosted_hostedProtocol_summary_1942)
          = hosted_hostedProtocol_Recovered(hosted_hostedProtocol_summary_1942)
      IN
      __QUINT_LAMBDA51((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
    [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA52(hosted_hostedProtocol___1945) == TRUE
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
      __QUINT_LAMBDA55(hosted_hostedProtocol_summary_1972) ==
        LET (*
          @type: (() => Accepted({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | Exported(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Latest({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int }) | NoReturn({ tag: Str }) | Pending({ tag: Str }) | Quiet({ tag: Str }) | Recovered(Seq({ row: { ballot: Str, revision: Int, slot: Int, time: Int, voter: Str }, salt: Int })) | Refused(Str));
        *)
        hosted_hostedProtocol_outcome ==
          hosted_hostedProtocol_recoveredFrom(hosted_hostedProtocol_archive, hosted_hostedProtocol_summary_1972)
        IN
        hosted_hostedProtocol_outcome
            = hosted_hostedProtocol_Recovered(hosted_hostedProtocol_summary_1972)
          \/ (CASE VariantTag((hosted_hostedProtocol_outcome)) = "Refused"
              -> LET (*
                @type: ((Str) => Bool);
              *)
              __QUINT_LAMBDA53(hosted_hostedProtocol___1962) == TRUE
              IN
              __QUINT_LAMBDA53((VariantGetUnsafe("Refused", (hosted_hostedProtocol_outcome))))
            [] OTHER
              -> (LET (*
                @type: ((q) => Bool);
              *)
              __QUINT_LAMBDA54(hosted_hostedProtocol___1965) == FALSE
              IN
              __QUINT_LAMBDA54({})))
      IN
      __QUINT_LAMBDA55((VariantGetUnsafe("Some", hosted_hostedProtocol_checkpoint)))
    [] VariantTag(hosted_hostedProtocol_checkpoint) = "None"
      -> LET (*
        @type: (({ tag: Str }) => Bool);
      *)
      __QUINT_LAMBDA56(hosted_hostedProtocol___1975) == TRUE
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
  ((((((((((((hosted_hostedProtocol_slotsContiguous
                            /\ hosted_hostedProtocol_revisionsInOrder)
                          /\ hosted_hostedProtocol_insideTheWindow)
                        /\ hosted_hostedProtocol_verifierAccepts)
                      /\ hosted_hostedProtocol_reservesWhatLocalAdmits)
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
