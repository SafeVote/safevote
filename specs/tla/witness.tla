-------------------------------- MODULE witness --------------------------------

EXTENDS Integers, Sequences, FiniteSets, TLC, Apalache, Variants

(*
  @type: (() => Set(Str));
*)
FOUR == { "w1", "w2", "w3", "w4" }

(*
  @type: (() => Set(Str));
*)
THREES == { "q123", "q124", "q134", "q234" }

(*
  @type: (() => (Str -> Set(Str)));
*)
MEMBERS_OF_THREES ==
  SetAsFun({ <<"q123", { "w1", "w2", "w3" }>>,
    <<"q124", { "w1", "w2", "w4" }>>,
    <<"q134", { "w1", "w3", "w4" }>>,
    <<"q234", { "w2", "w3", "w4" }>> })

(*
  @type: (() => Set(Str));
*)
TREE == { "g", "a", "b", "aa", "ab" }

(*
  @type: (() => (Str -> Set(Str)));
*)
TREE_PREFIXES ==
  SetAsFun({ <<"g", {"g"}>>,
    <<"a", { "g", "a" }>>,
    <<"b", { "g", "b" }>>,
    <<"aa", { "g", "a", "aa" }>>,
    <<"ab", { "g", "a", "ab" }>> })

VARIABLE
  (*
    @type: (Str -> Str);
  *)
  witness_witnessProtocol_cursor

(*
  @type: (() => Str);
*)
witness_witnessProtocol_GENESIS == "g"

VARIABLE
  (*
    @type: Set(<<Str, Str>>);
  *)
  witness_witnessProtocol_closeFile

VARIABLE
  (*
    @type: Set(<<Str, Str>>);
  *)
  witness_witnessProtocol_attested

VARIABLE
  (*
    @type: Set(<<Str, Str>>);
  *)
  witness_witnessProtocol_closeVotes

VARIABLE
  (*
    @type: Bool;
  *)
  witness_witnessProtocol_ended

(*
  @type: (() => Set(Str));
*)
witness_witnessProtocol_FAULTY == {"w1"}

(*
  @type: (() => Set(Str));
*)
witness_witnessProtocol_WITNESSES == FOUR

(*
  @type: (() => Set(Str));
*)
witness_witnessProtocol_BOARDS == TREE

(*
  @type: (() => (Str -> Set(Str)));
*)
witness_witnessProtocol_PREFIXES == TREE_PREFIXES

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_deadline ==
  ~witness_witnessProtocol_ended
    /\ witness_witnessProtocol_ended' := TRUE
    /\ witness_witnessProtocol_cursor' := witness_witnessProtocol_cursor
    /\ witness_witnessProtocol_closeFile' := witness_witnessProtocol_closeFile
    /\ witness_witnessProtocol_attested' := witness_witnessProtocol_attested
    /\ witness_witnessProtocol_closeVotes' := witness_witnessProtocol_closeVotes

(*
  @type: (() => Set(Str));
*)
witness_witnessProtocol_QUORUMS == THREES

(*
  @type: (() => (Str -> Set(Str)));
*)
witness_witnessProtocol_MEMBERS == MEMBERS_OF_THREES

(*
  @type: ((Str, Str) => Bool);
*)
witness_witnessProtocol_signedClose(witness_witnessProtocol_w_201, witness_witnessProtocol_b_201) ==
  witness_witnessProtocol_w_201 \in witness_witnessProtocol_FAULTY
    \/ <<witness_witnessProtocol_w_201, witness_witnessProtocol_b_201>>
      \in witness_witnessProtocol_closeVotes

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_votesArePersisted ==
  \A witness_witnessProtocol_x_574 \in witness_witnessProtocol_closeVotes:
    witness_witnessProtocol_x_574 \in witness_witnessProtocol_closeFile

(*
  @type: ((Str, Str) => Bool);
*)
witness_witnessProtocol_signedLive(witness_witnessProtocol_w_185, witness_witnessProtocol_b_185) ==
  witness_witnessProtocol_w_185 \in witness_witnessProtocol_FAULTY
    \/ <<witness_witnessProtocol_w_185, witness_witnessProtocol_b_185>>
      \in witness_witnessProtocol_attested

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_oneCloseEach ==
  \A witness_witnessProtocol_x_566 \in witness_witnessProtocol_closeFile:
    \A witness_witnessProtocol_y_564 \in witness_witnessProtocol_closeFile:
      witness_witnessProtocol_x_566[1] = witness_witnessProtocol_y_564[1]
        => witness_witnessProtocol_x_566[2] = witness_witnessProtocol_y_564[2]

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_noCloseBeforeTheEnd ==
  ~witness_witnessProtocol_ended => witness_witnessProtocol_closeVotes = {}

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_init ==
  witness_witnessProtocol_cursor
      = [
        witness_witnessProtocol_w_242 \in witness_witnessProtocol_WITNESSES |->
          witness_witnessProtocol_GENESIS
      ]
    /\ witness_witnessProtocol_closeFile = {}
    /\ witness_witnessProtocol_attested = {}
    /\ witness_witnessProtocol_closeVotes = {}
    /\ witness_witnessProtocol_ended = FALSE

(*
  @type: (() => Set(Str));
*)
witness_witnessProtocol_HONEST ==
  witness_witnessProtocol_WITNESSES \ witness_witnessProtocol_FAULTY

(*
  @type: ((Str, Str) => Bool);
*)
witness_witnessProtocol_extends(witness_witnessProtocol_longer_60, witness_witnessProtocol_shorter_60) ==
  witness_witnessProtocol_shorter_60
    \in (witness_witnessProtocol_PREFIXES)[witness_witnessProtocol_longer_60]

(*
  @type: ((Str) => Bool);
*)
witness_witnessProtocol_certifiedClose(witness_witnessProtocol_b_237) ==
  \E witness_witnessProtocol_q_235 \in witness_witnessProtocol_QUORUMS:
    \A witness_witnessProtocol_w_233 \in (witness_witnessProtocol_MEMBERS)[
      witness_witnessProtocol_q_235
    ]:
      witness_witnessProtocol_signedClose(witness_witnessProtocol_w_233, witness_witnessProtocol_b_237)

(*
  @type: ((Str) => Bool);
*)
witness_witnessProtocol_certifiedLive(witness_witnessProtocol_b_219) ==
  \E witness_witnessProtocol_q_217 \in witness_witnessProtocol_QUORUMS:
    \A witness_witnessProtocol_w_215 \in (witness_witnessProtocol_MEMBERS)[
      witness_witnessProtocol_q_217
    ]:
      witness_witnessProtocol_signedLive(witness_witnessProtocol_w_215, witness_witnessProtocol_b_219)

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_everyWitnessHasACursor ==
  DOMAIN witness_witnessProtocol_cursor = witness_witnessProtocol_WITNESSES

(*
  @type: ((Str, Str) => Bool);
*)
witness_witnessProtocol_mayAttest(witness_witnessProtocol_w_286, witness_witnessProtocol_b_286) ==
  witness_witnessProtocol_w_286 \in witness_witnessProtocol_HONEST
    /\ witness_witnessProtocol_b_286 \in witness_witnessProtocol_BOARDS
    /\ (\A witness_witnessProtocol_saved_278 \in witness_witnessProtocol_closeFile:
      witness_witnessProtocol_saved_278[1] /= witness_witnessProtocol_w_286)
    /\ witness_witnessProtocol_extends(witness_witnessProtocol_b_286, witness_witnessProtocol_cursor[
      witness_witnessProtocol_w_286
    ])

(*
  @type: ((Str, Str) => Bool);
*)
witness_witnessProtocol_mayClose(witness_witnessProtocol_w_355, witness_witnessProtocol_b_355) ==
  witness_witnessProtocol_w_355 \in witness_witnessProtocol_HONEST
    /\ witness_witnessProtocol_b_355 \in witness_witnessProtocol_BOARDS
    /\ witness_witnessProtocol_ended
    /\ witness_witnessProtocol_extends(witness_witnessProtocol_b_355, witness_witnessProtocol_cursor[
      witness_witnessProtocol_w_355
    ])
    /\ (\A witness_witnessProtocol_saved_352 \in witness_witnessProtocol_closeFile:
      witness_witnessProtocol_saved_352[1] /= witness_witnessProtocol_w_355
        \/ witness_witnessProtocol_saved_352[2] = witness_witnessProtocol_b_355)

(*
  @type: ((Str) => Bool);
*)
witness_witnessProtocol_rollback(witness_witnessProtocol_w_445) ==
  witness_witnessProtocol_w_445 \in witness_witnessProtocol_HONEST
    /\ witness_witnessProtocol_cursor'
      := [
        witness_witnessProtocol_cursor EXCEPT
          ![witness_witnessProtocol_w_445] = witness_witnessProtocol_GENESIS
      ]
    /\ witness_witnessProtocol_closeFile'
      := {
        witness_witnessProtocol_saved_431 \in witness_witnessProtocol_closeFile:
          witness_witnessProtocol_saved_431[1] /= witness_witnessProtocol_w_445
      }
    /\ witness_witnessProtocol_attested' := witness_witnessProtocol_attested
    /\ witness_witnessProtocol_closeVotes' := witness_witnessProtocol_closeVotes
    /\ witness_witnessProtocol_ended' := witness_witnessProtocol_ended

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_twoClosesCertified ==
  \E witness_witnessProtocol_a_682 \in witness_witnessProtocol_BOARDS:
    \E witness_witnessProtocol_b_680 \in witness_witnessProtocol_BOARDS:
      (witness_witnessProtocol_a_682 /= witness_witnessProtocol_b_680
          /\ witness_witnessProtocol_certifiedClose(witness_witnessProtocol_a_682))
        /\ witness_witnessProtocol_certifiedClose(witness_witnessProtocol_b_680)

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_oneCertifiedClose ==
  \A witness_witnessProtocol_a_502 \in witness_witnessProtocol_BOARDS:
    \A witness_witnessProtocol_b_500 \in witness_witnessProtocol_BOARDS:
      witness_witnessProtocol_certifiedClose(witness_witnessProtocol_a_502)
        /\ witness_witnessProtocol_certifiedClose(witness_witnessProtocol_b_500)
        => witness_witnessProtocol_a_502 = witness_witnessProtocol_b_500

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_forkedPrefixesCertified ==
  \E witness_witnessProtocol_a_706 \in witness_witnessProtocol_BOARDS:
    \E witness_witnessProtocol_b_704 \in witness_witnessProtocol_BOARDS:
      ((witness_witnessProtocol_certifiedLive(witness_witnessProtocol_a_706)
            /\ witness_witnessProtocol_certifiedLive(witness_witnessProtocol_b_704))
          /\ ~(witness_witnessProtocol_extends(witness_witnessProtocol_a_706, witness_witnessProtocol_b_704)))
        /\ ~(witness_witnessProtocol_extends(witness_witnessProtocol_b_704, witness_witnessProtocol_a_706))

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_certifiedPrefixesOrdered ==
  \A witness_witnessProtocol_a_524 \in witness_witnessProtocol_BOARDS:
    \A witness_witnessProtocol_b_522 \in witness_witnessProtocol_BOARDS:
      witness_witnessProtocol_certifiedLive(witness_witnessProtocol_a_524)
        /\ witness_witnessProtocol_certifiedLive(witness_witnessProtocol_b_522)
        => witness_witnessProtocol_extends(witness_witnessProtocol_a_524, witness_witnessProtocol_b_522)
          \/ witness_witnessProtocol_extends(witness_witnessProtocol_b_522, witness_witnessProtocol_a_524)

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_reopenedAfterClose ==
  \E witness_witnessProtocol_a_725 \in witness_witnessProtocol_BOARDS:
    \E witness_witnessProtocol_b_723 \in witness_witnessProtocol_BOARDS:
      (witness_witnessProtocol_certifiedLive(witness_witnessProtocol_a_725)
          /\ witness_witnessProtocol_certifiedClose(witness_witnessProtocol_b_723))
        /\ ~(witness_witnessProtocol_extends(witness_witnessProtocol_b_723, witness_witnessProtocol_a_725))

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_closeExtendsCertifiedPrefixes ==
  \A witness_witnessProtocol_a_542 \in witness_witnessProtocol_BOARDS:
    \A witness_witnessProtocol_b_540 \in witness_witnessProtocol_BOARDS:
      witness_witnessProtocol_certifiedLive(witness_witnessProtocol_a_542)
        /\ witness_witnessProtocol_certifiedClose(witness_witnessProtocol_b_540)
        => witness_witnessProtocol_extends(witness_witnessProtocol_b_540, witness_witnessProtocol_a_542)

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_quorumsIntersect ==
  \A witness_witnessProtocol_p_83 \in witness_witnessProtocol_QUORUMS:
    \A witness_witnessProtocol_q_81 \in witness_witnessProtocol_QUORUMS:
      \E witness_witnessProtocol_w_79 \in witness_witnessProtocol_HONEST:
        witness_witnessProtocol_w_79
            \in (witness_witnessProtocol_MEMBERS)[witness_witnessProtocol_p_83]
          /\ witness_witnessProtocol_w_79
            \in (witness_witnessProtocol_MEMBERS)[witness_witnessProtocol_q_81]

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_prefixesAreATree ==
  witness_witnessProtocol_GENESIS \in witness_witnessProtocol_BOARDS
    /\ (\A witness_witnessProtocol_a_98 \in witness_witnessProtocol_BOARDS:
      witness_witnessProtocol_extends(witness_witnessProtocol_a_98, witness_witnessProtocol_a_98)
        /\ witness_witnessProtocol_extends(witness_witnessProtocol_a_98, (witness_witnessProtocol_GENESIS)))
    /\ (\A witness_witnessProtocol_a_117 \in witness_witnessProtocol_BOARDS:
      \A witness_witnessProtocol_b_115 \in witness_witnessProtocol_BOARDS:
        witness_witnessProtocol_extends(witness_witnessProtocol_a_117, witness_witnessProtocol_b_115)
          /\ witness_witnessProtocol_extends(witness_witnessProtocol_b_115, witness_witnessProtocol_a_117)
          => witness_witnessProtocol_a_117 = witness_witnessProtocol_b_115)
    /\ (\A witness_witnessProtocol_a_140 \in witness_witnessProtocol_BOARDS:
      \A witness_witnessProtocol_b_138 \in witness_witnessProtocol_BOARDS:
        \A witness_witnessProtocol_c_136 \in witness_witnessProtocol_BOARDS:
          witness_witnessProtocol_extends(witness_witnessProtocol_a_140, witness_witnessProtocol_b_138)
            /\ witness_witnessProtocol_extends(witness_witnessProtocol_b_138, witness_witnessProtocol_c_136)
            => witness_witnessProtocol_extends(witness_witnessProtocol_a_140, witness_witnessProtocol_c_136))
    /\ (\A witness_witnessProtocol_a_167 \in witness_witnessProtocol_BOARDS:
      \A witness_witnessProtocol_b_165 \in witness_witnessProtocol_BOARDS:
        \A witness_witnessProtocol_c_163 \in witness_witnessProtocol_BOARDS:
          witness_witnessProtocol_extends(witness_witnessProtocol_a_167, witness_witnessProtocol_b_165)
            /\ witness_witnessProtocol_extends(witness_witnessProtocol_a_167, witness_witnessProtocol_c_163)
            => witness_witnessProtocol_extends(witness_witnessProtocol_b_165, witness_witnessProtocol_c_163)
              \/ witness_witnessProtocol_extends(witness_witnessProtocol_c_163, witness_witnessProtocol_b_165))

(*
  @type: (() => Bool);
*)
q_init == witness_witnessProtocol_init

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_onlyHonestState ==
  (\A witness_witnessProtocol_x_595 \in witness_witnessProtocol_closeFile:
      witness_witnessProtocol_x_595[1] \in witness_witnessProtocol_HONEST
        /\ witness_witnessProtocol_x_595[2] \in witness_witnessProtocol_BOARDS)
    /\ (\A witness_witnessProtocol_x_610 \in witness_witnessProtocol_attested:
      witness_witnessProtocol_x_610[1] \in witness_witnessProtocol_HONEST
        /\ witness_witnessProtocol_x_610[2] \in witness_witnessProtocol_BOARDS)
    /\ (\A witness_witnessProtocol_w_619 \in witness_witnessProtocol_HONEST:
      witness_witnessProtocol_cursor[witness_witnessProtocol_w_619]
        \in witness_witnessProtocol_BOARDS)

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_attestedBelowCursor ==
  \A witness_witnessProtocol_x_634 \in witness_witnessProtocol_attested:
    witness_witnessProtocol_extends(witness_witnessProtocol_cursor[
      witness_witnessProtocol_x_634[1]
    ], witness_witnessProtocol_x_634[2])

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_closeExtendsCursor ==
  \A witness_witnessProtocol_x_648 \in witness_witnessProtocol_closeFile:
    witness_witnessProtocol_extends(witness_witnessProtocol_x_648[2], witness_witnessProtocol_cursor[
      witness_witnessProtocol_x_648[1]
    ])

(*
  @type: ((Str, Str) => Bool);
*)
witness_witnessProtocol_attest(witness_witnessProtocol_w_320, witness_witnessProtocol_b_320) ==
  witness_witnessProtocol_mayAttest(witness_witnessProtocol_w_320, witness_witnessProtocol_b_320)
    /\ witness_witnessProtocol_cursor'
      := [
        witness_witnessProtocol_cursor EXCEPT
          ![witness_witnessProtocol_w_320] = witness_witnessProtocol_b_320
      ]
    /\ witness_witnessProtocol_attested'
      := witness_witnessProtocol_attested
        \union {<<witness_witnessProtocol_w_320, witness_witnessProtocol_b_320>>}
    /\ witness_witnessProtocol_closeFile' := witness_witnessProtocol_closeFile
    /\ witness_witnessProtocol_closeVotes' := witness_witnessProtocol_closeVotes
    /\ witness_witnessProtocol_ended' := witness_witnessProtocol_ended

(*
  @type: ((Str, Str) => Bool);
*)
witness_witnessProtocol_close(witness_witnessProtocol_w_391, witness_witnessProtocol_b_391) ==
  witness_witnessProtocol_mayClose(witness_witnessProtocol_w_391, witness_witnessProtocol_b_391)
    /\ witness_witnessProtocol_closeFile'
      := witness_witnessProtocol_closeFile
        \union {<<witness_witnessProtocol_w_391, witness_witnessProtocol_b_391>>}
    /\ witness_witnessProtocol_closeVotes'
      := witness_witnessProtocol_closeVotes
        \union {<<witness_witnessProtocol_w_391, witness_witnessProtocol_b_391>>}
    /\ witness_witnessProtocol_cursor' := witness_witnessProtocol_cursor
    /\ witness_witnessProtocol_attested' := witness_witnessProtocol_attested
    /\ witness_witnessProtocol_ended' := witness_witnessProtocol_ended

(*
  @type: (() => Bool);
*)
shapeIsThreeOfFour ==
  witness_witnessProtocol_quorumsIntersect
    /\ witness_witnessProtocol_prefixesAreATree
    /\ (\A b_905 \in TREE:
      witness_witnessProtocol_certifiedClose(b_905)
        = (Cardinality({
          w_899 \in FOUR:
            witness_witnessProtocol_signedClose(w_899, b_905)
        })
          >= 3))
    /\ (\A b_922 \in TREE:
      witness_witnessProtocol_certifiedLive(b_922)
        = (Cardinality({
          w_916 \in FOUR:
            witness_witnessProtocol_signedLive(w_916, b_922)
        })
          >= 3))

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_attestAny ==
  \E witness_witnessProtocol_w \in witness_witnessProtocol_WITNESSES:
    \E witness_witnessProtocol_b \in witness_witnessProtocol_BOARDS:
      witness_witnessProtocol_attest(witness_witnessProtocol_w, witness_witnessProtocol_b)

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_closeAny ==
  \E witness_witnessProtocol_w \in witness_witnessProtocol_WITNESSES:
    \E witness_witnessProtocol_b \in witness_witnessProtocol_BOARDS:
      witness_witnessProtocol_close(witness_witnessProtocol_w, witness_witnessProtocol_b)

(*
  @type: (() => Bool);
*)
q_inv ==
  ((((((((((witness_witnessProtocol_oneCertifiedClose
                        /\ witness_witnessProtocol_certifiedPrefixesOrdered)
                      /\ witness_witnessProtocol_closeExtendsCertifiedPrefixes)
                    /\ witness_witnessProtocol_oneCloseEach)
                  /\ witness_witnessProtocol_votesArePersisted)
                /\ witness_witnessProtocol_everyWitnessHasACursor)
              /\ witness_witnessProtocol_onlyHonestState)
            /\ witness_witnessProtocol_attestedBelowCursor)
          /\ witness_witnessProtocol_closeExtendsCursor)
        /\ witness_witnessProtocol_noCloseBeforeTheEnd)
      /\ shapeIsThreeOfFour)

(*
  @type: (() => Bool);
*)
witness_witnessProtocol_step ==
  witness_witnessProtocol_attestAny
    \/ witness_witnessProtocol_closeAny
    \/ witness_witnessProtocol_deadline

(*
  @type: (() => Bool);
*)
q_step == witness_witnessProtocol_step

================================================================================
