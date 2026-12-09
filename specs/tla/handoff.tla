-------------------------------- MODULE handoff --------------------------------

EXTENDS Integers, Sequences, FiniteSets, TLC, Apalache, Variants

(*
  @type: ((Str, Str, Int, Str) => { home: Str, row: Str, slot: Int, token: Str });
*)
task(t_3120, d_3120, slot_3120, r_3120) ==
  [token |-> t_3120, home |-> d_3120, slot |-> slot_3120, row |-> r_3120]

(*
  @type: (() => Set(Str));
*)
handoff_handoffProtocol_BINDINGS == { "t1", "t2", "t3" }

VARIABLE
  (*
    @type: Str;
  *)
  handoff_handoffProtocol_owner

VARIABLE
  (*
    @type: Set(Str);
  *)
  handoff_handoffProtocol_spent

VARIABLE
  (*
    @type: Bool;
  *)
  handoff_handoffProtocol_stopped

VARIABLE
  (*
    @type: (Str -> { born: Int, frozen: Bool, instance: Str, kept: Int, made: Bool, retired: Bool, rows: Seq(Str), writer: Str });
  *)
  handoff_handoffProtocol_db

VARIABLE
  (*
    @type: Str;
  *)
  handoff_handoffProtocol_winner

VARIABLE
  (*
    @type: Seq(Str);
  *)
  handoff_handoffProtocol_records

VARIABLE
  (*
    @type: Str;
  *)
  handoff_handoffProtocol_intent

VARIABLE
  (*
    @type: Str;
  *)
  handoff_handoffProtocol_heir

VARIABLE
  (*
    @type: Int;
  *)
  handoff_handoffProtocol_gen

VARIABLE
  (*
    @type: Seq(Str);
  *)
  handoff_handoffProtocol_basis

VARIABLE
  (*
    @type: (Int -> Str);
  *)
  handoff_handoffProtocol_archive

VARIABLE
  (*
    @type: Set({ home: Str, row: Str, slot: Int, token: Str });
  *)
  handoff_handoffProtocol_cleared

VARIABLE
  (*
    @type: Seq(Str);
  *)
  handoff_handoffProtocol_cursor

VARIABLE
  (*
    @type: Set({ gen: Int, heir: Str, prefix: Seq(Str) });
  *)
  handoff_handoffProtocol_certs

VARIABLE
  (*
    @type: Bool;
  *)
  handoff_handoffProtocol_ended

VARIABLE
  (*
    @type: Set(<<Int, Str>>);
  *)
  handoff_handoffProtocol_released

VARIABLE
  (*
    @type: Set(Str);
  *)
  handoff_handoffProtocol_reserved

VARIABLE
  (*
    @type: Seq(Str);
  *)
  handoff_handoffProtocol_witnessed

VARIABLE
  (*
    @type: Bool;
  *)
  handoff_handoffProtocol_certificateDroppedReceipt

VARIABLE
  (*
    @type: Bool;
  *)
  handoff_handoffProtocol_certificateDroppedWitnessed

(*
  @type: ((Seq(Str), Seq(Str)) => Bool);
*)
handoff_handoffProtocol_startsWith(handoff_handoffProtocol_longer_154, handoff_handoffProtocol_shorter_154) ==
  Len(handoff_handoffProtocol_shorter_154)
      <= Len(handoff_handoffProtocol_longer_154)
    /\ (\A handoff_handoffProtocol_i_151 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var1 == DOMAIN handoff_handoffProtocol_shorter_154
    IN
    IF __quint_var1 = {}
    THEN {}
    ELSE (__quint_var1 \union {0})
      \ {(Len(handoff_handoffProtocol_shorter_154))}:
      handoff_handoffProtocol_shorter_154[(handoff_handoffProtocol_i_151 + 1)]
        = handoff_handoffProtocol_longer_154[
          (handoff_handoffProtocol_i_151 + 1)
        ])

(*
  @type: (({ gen: Int, heir: Str, prefix: Seq(Str) }, Str) => { born: Int, frozen: Bool, instance: Str, kept: Int, made: Bool, retired: Bool, rows: Seq(Str), writer: Str });
*)
handoff_handoffProtocol_candidate(handoff_handoffProtocol_c_1706, handoff_handoffProtocol_d_1706) ==
  [made |-> TRUE,
    writer |-> handoff_handoffProtocol_c_1706["heir"],
    instance |-> handoff_handoffProtocol_d_1706,
    retired |-> TRUE,
    frozen |-> FALSE,
    rows |-> handoff_handoffProtocol_c_1706["prefix"],
    kept |-> Len(handoff_handoffProtocol_c_1706["prefix"]),
    born |-> Len(handoff_handoffProtocol_c_1706["prefix"])]

(*
  @type: (() => Str);
*)
handoff_handoffProtocol_FIRST == "t1"

(*
  @type: (() => Str);
*)
handoff_handoffProtocol_HOME == "d1"

(*
  @type: (() => Set(Str));
*)
handoff_handoffProtocol_DBS == { "d1", "d2", "d3" }

(*
  @type: (() => { born: Int, frozen: Bool, instance: Str, kept: Int, made: Bool, retired: Bool, rows: Seq(Str), writer: Str });
*)
handoff_handoffProtocol_NO_DB ==
  [made |-> FALSE,
    writer |-> "",
    instance |-> "",
    retired |-> FALSE,
    frozen |-> FALSE,
    rows |-> <<>>,
    kept |-> 0,
    born |-> 0]

(*
  @type: ((Seq(Str), Str) => Bool);
*)
handoff_handoffProtocol_holds(handoff_handoffProtocol_rows_127, handoff_handoffProtocol_r_127) ==
  \E handoff_handoffProtocol_i_125 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var2 == DOMAIN handoff_handoffProtocol_rows_127
  IN
  IF __quint_var2 = {}
  THEN {}
  ELSE (__quint_var2 \union {0}) \ {(Len(handoff_handoffProtocol_rows_127))}:
    handoff_handoffProtocol_rows_127[(handoff_handoffProtocol_i_125 + 1)]
      = handoff_handoffProtocol_r_127

(*
  @type: (() => Set(Str));
*)
handoff_handoffProtocol_ROWS == { "r1", "r2", "r3" }

(*
  @type: ((Str) => Seq(Str));
*)
handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_172) ==
  SubSeq(handoff_handoffProtocol_db[handoff_handoffProtocol_d_172]["rows"], (0
    + 1), handoff_handoffProtocol_db[handoff_handoffProtocol_d_172]["kept"])

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_witnessesKept ==
  handoff_handoffProtocol_cursor' := handoff_handoffProtocol_cursor
    /\ handoff_handoffProtocol_certs' := handoff_handoffProtocol_certs

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_ghostsKept ==
  handoff_handoffProtocol_witnessed' := handoff_handoffProtocol_witnessed
    /\ handoff_handoffProtocol_certificateDroppedReceipt'
      := handoff_handoffProtocol_certificateDroppedReceipt
    /\ handoff_handoffProtocol_certificateDroppedWitnessed'
      := handoff_handoffProtocol_certificateDroppedWitnessed

(*
  @type: ((Seq(Str)) => Bool);
*)
handoff_handoffProtocol_archived(handoff_handoffProtocol_rows_258) ==
  \A handoff_handoffProtocol_i_256 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var0 == DOMAIN handoff_handoffProtocol_rows_258
  IN
  IF __quint_var0 = {}
  THEN {}
  ELSE (__quint_var0 \union {0}) \ {(Len(handoff_handoffProtocol_rows_258))}:
    handoff_handoffProtocol_i_256 \in DOMAIN handoff_handoffProtocol_archive
      /\ handoff_handoffProtocol_archive[handoff_handoffProtocol_i_256]
        = handoff_handoffProtocol_rows_258[(handoff_handoffProtocol_i_256 + 1)]

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_authorityKept ==
  handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_stopped' := handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_heir' := handoff_handoffProtocol_heir
    /\ handoff_handoffProtocol_records' := handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_intent' := handoff_handoffProtocol_intent
    /\ handoff_handoffProtocol_spent' := handoff_handoffProtocol_spent
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_basis' := handoff_handoffProtocol_basis

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_mayFinish(handoff_handoffProtocol_d_1879) ==
  handoff_handoffProtocol_gen > 1
    /\ ~handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_records = handoff_handoffProtocol_basis
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1879]["made"]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1879]["instance"]
      = handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1879]["writer"]
      = handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1879]["retired"]
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1879]["frozen"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1879]["rows"]
      = handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1879]["kept"]
      = Len(handoff_handoffProtocol_records)

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_init ==
  handoff_handoffProtocol_gen = 1
    /\ handoff_handoffProtocol_owner = handoff_handoffProtocol_FIRST
    /\ handoff_handoffProtocol_stopped = FALSE
    /\ handoff_handoffProtocol_heir = ""
    /\ handoff_handoffProtocol_records = <<>>
    /\ handoff_handoffProtocol_intent = ""
    /\ handoff_handoffProtocol_spent = {(handoff_handoffProtocol_FIRST)}
    /\ handoff_handoffProtocol_winner = handoff_handoffProtocol_HOME
    /\ handoff_handoffProtocol_basis = <<>>
    /\ handoff_handoffProtocol_archive = SetAsFun({})
    /\ handoff_handoffProtocol_db
      = [
        handoff_handoffProtocol_d_365 \in handoff_handoffProtocol_DBS |->
          IF handoff_handoffProtocol_d_365 = handoff_handoffProtocol_HOME
          THEN [
            [
              [ (handoff_handoffProtocol_NO_DB) EXCEPT !["made"] = TRUE ] EXCEPT
                !["writer"] = handoff_handoffProtocol_FIRST
            ] EXCEPT
              !["instance"] = handoff_handoffProtocol_HOME
          ]
          ELSE handoff_handoffProtocol_NO_DB
      ]
    /\ handoff_handoffProtocol_cleared = {}
    /\ handoff_handoffProtocol_cursor = <<>>
    /\ handoff_handoffProtocol_certs = {}
    /\ handoff_handoffProtocol_ended = FALSE
    /\ handoff_handoffProtocol_released = {}
    /\ handoff_handoffProtocol_reserved = {}
    /\ handoff_handoffProtocol_witnessed = <<>>
    /\ handoff_handoffProtocol_certificateDroppedReceipt = FALSE
    /\ handoff_handoffProtocol_certificateDroppedWitnessed = FALSE

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_entered(handoff_handoffProtocol_t_183) ==
  handoff_handoffProtocol_owner = handoff_handoffProtocol_t_183
    /\ ~handoff_handoffProtocol_stopped

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_bound(handoff_handoffProtocol_t_210, handoff_handoffProtocol_d_210) ==
  (handoff_handoffProtocol_db[handoff_handoffProtocol_d_210]["made"]
      /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_210]["writer"]
        = handoff_handoffProtocol_t_210)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_210]["retired"])

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_releasedIsRecorded ==
  \A handoff_handoffProtocol_x_2879 \in handoff_handoffProtocol_released:
    handoff_handoffProtocol_x_2879[1] < Len(handoff_handoffProtocol_records)
      /\ handoff_handoffProtocol_records[
        (handoff_handoffProtocol_x_2879[1] + 1)
      ]
        = handoff_handoffProtocol_x_2879[2]

(*
  @type: (() => Set(<<Str, Str>>));
*)
handoff_handoffProtocol_WRITERS ==
  handoff_handoffProtocol_BINDINGS \X handoff_handoffProtocol_DBS

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_reservedIsKept ==
  \A handoff_handoffProtocol_r_2942 \in handoff_handoffProtocol_reserved:
    handoff_handoffProtocol_holds(handoff_handoffProtocol_records, handoff_handoffProtocol_r_2942)
      \/ (handoff_handoffProtocol_db[handoff_handoffProtocol_winner]["writer"]
          = handoff_handoffProtocol_owner
        /\ handoff_handoffProtocol_holds(handoff_handoffProtocol_db[
          handoff_handoffProtocol_winner
        ][
          "rows"
        ], handoff_handoffProtocol_r_2942))

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_staleDatabasesAreRetired ==
  \A handoff_handoffProtocol_d_2790 \in handoff_handoffProtocol_DBS:
    handoff_handoffProtocol_db[handoff_handoffProtocol_d_2790]["made"]
      /\ ((handoff_handoffProtocol_db[handoff_handoffProtocol_d_2790]["writer"]
            /= handoff_handoffProtocol_owner
          \/ handoff_handoffProtocol_stopped)
        \/ handoff_handoffProtocol_d_2790 /= handoff_handoffProtocol_winner)
      => handoff_handoffProtocol_db[handoff_handoffProtocol_d_2790]["retired"]

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_certificateCoversReservations ==
  \A handoff_handoffProtocol_c_2964 \in handoff_handoffProtocol_certs:
    handoff_handoffProtocol_stopped
      /\ handoff_handoffProtocol_c_2964["gen"] = handoff_handoffProtocol_gen
      => (\A handoff_handoffProtocol_r_2961 \in handoff_handoffProtocol_reserved:
        handoff_handoffProtocol_holds(handoff_handoffProtocol_c_2964["prefix"], handoff_handoffProtocol_r_2961))

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_certificateKeepsReleased ==
  ~handoff_handoffProtocol_certificateDroppedReceipt

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_certificateKeepsWitnessed ==
  ~handoff_handoffProtocol_certificateDroppedWitnessed

(*
  @type: (() => Set(Int));
*)
handoff_handoffProtocol_SLOTS ==
  0 .. Cardinality((handoff_handoffProtocol_ROWS))

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_successorStartsFromCertificate ==
  (\A handoff_handoffProtocol_d_2842 \in handoff_handoffProtocol_DBS:
      handoff_handoffProtocol_db[handoff_handoffProtocol_d_2842]["made"]
        /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2842]["writer"]
          /= handoff_handoffProtocol_FIRST
        => (\E handoff_handoffProtocol_c_2839 \in handoff_handoffProtocol_certs:
          handoff_handoffProtocol_c_2839["heir"]
              = handoff_handoffProtocol_db[handoff_handoffProtocol_d_2842][
                "writer"
              ]
            /\ handoff_handoffProtocol_startsWith(handoff_handoffProtocol_db[
              handoff_handoffProtocol_d_2842
            ][
              "rows"
            ], handoff_handoffProtocol_c_2839["prefix"])
            /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2842][
              "kept"
            ]
              >= Len(handoff_handoffProtocol_c_2839["prefix"])))
    /\ (\A handoff_handoffProtocol_c_2857 \in handoff_handoffProtocol_certs:
      handoff_handoffProtocol_startsWith(handoff_handoffProtocol_records, handoff_handoffProtocol_c_2857[
          "prefix"
        ])
        /\ handoff_handoffProtocol_startsWith(handoff_handoffProtocol_witnessed,
        handoff_handoffProtocol_c_2857["prefix"]))

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_witnessedIsKept ==
  handoff_handoffProtocol_startsWith(handoff_handoffProtocol_records, handoff_handoffProtocol_cursor)
    /\ handoff_handoffProtocol_cursor = handoff_handoffProtocol_witnessed

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_generationsAreCounted ==
  handoff_handoffProtocol_gen = Cardinality(handoff_handoffProtocol_spent)
    /\ handoff_handoffProtocol_owner \in handoff_handoffProtocol_spent
    /\ (handoff_handoffProtocol_stopped
      => handoff_handoffProtocol_heir /= ""
        /\ ~(handoff_handoffProtocol_heir \in handoff_handoffProtocol_spent))

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_retainedOnce ==
  (\A handoff_handoffProtocol_i_3019 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var9 == DOMAIN handoff_handoffProtocol_records
    IN
    IF __quint_var9 = {}
    THEN {}
    ELSE (__quint_var9 \union {0}) \ {(Len(handoff_handoffProtocol_records))}:
      \A handoff_handoffProtocol_j_3017 \in LET (*
        @type: (() => Set(Int));
      *)
      __quint_var10 == DOMAIN handoff_handoffProtocol_records
      IN
      IF __quint_var10 = {}
      THEN {}
      ELSE (__quint_var10 \union {0}) \ {(Len(handoff_handoffProtocol_records))}:
        handoff_handoffProtocol_records[(handoff_handoffProtocol_i_3019 + 1)]
          = handoff_handoffProtocol_records[
            (handoff_handoffProtocol_j_3017 + 1)
          ]
          => handoff_handoffProtocol_i_3019 = handoff_handoffProtocol_j_3017)
    /\ (handoff_handoffProtocol_intent = ""
      \/ ~(handoff_handoffProtocol_holds(handoff_handoffProtocol_records, handoff_handoffProtocol_intent)))

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_haltAccepts(handoff_handoffProtocol_d_1296) ==
  handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["made"]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["writer"]
      = handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["instance"]
      = handoff_handoffProtocol_winner
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["frozen"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["kept"]
      <= Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_1296)
      = SubSeq(handoff_handoffProtocol_records, (0 + 1), handoff_handoffProtocol_db[
        handoff_handoffProtocol_d_1296
      ][
        "kept"
      ])
    /\ (Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["rows"])
        = handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["kept"]
      \/ (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["kept"]
          = Len(handoff_handoffProtocol_records)
        /\ Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296][
          "rows"
        ])
          = handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["kept"]
            + 1
        /\ handoff_handoffProtocol_intent /= ""
        /\ handoff_handoffProtocol_intent
          = handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["rows"][
            (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1296]["kept"]
              + 1)
          ]))

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_historyKept ==
  handoff_handoffProtocol_released' := handoff_handoffProtocol_released
    /\ handoff_handoffProtocol_reserved' := handoff_handoffProtocol_reserved
    /\ handoff_handoffProtocol_ghostsKept

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_witnessAccepts ==
  handoff_handoffProtocol_archived(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_startsWith(handoff_handoffProtocol_records, handoff_handoffProtocol_cursor)

(*
  @type: (({ gen: Int, heir: Str, prefix: Seq(Str) }) => Bool);
*)
handoff_handoffProtocol_claimable(handoff_handoffProtocol_c_1672) ==
  handoff_handoffProtocol_c_1672 \in handoff_handoffProtocol_certs
    /\ handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_c_1672["gen"] = handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_c_1672["heir"] = handoff_handoffProtocol_heir
    /\ handoff_handoffProtocol_c_1672["prefix"]
      = handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_intent = ""
    /\ handoff_handoffProtocol_archived(handoff_handoffProtocol_c_1672["prefix"])
    /\ ~(Len(handoff_handoffProtocol_c_1672["prefix"])
      \in DOMAIN handoff_handoffProtocol_archive)

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_agrees(handoff_handoffProtocol_d_219) ==
  handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_219)
    = handoff_handoffProtocol_records

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_directRelease(handoff_handoffProtocol_d_2293) ==
  handoff_handoffProtocol_db[handoff_handoffProtocol_d_2293]["made"]
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_2293]["retired"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2293]["kept"]
      < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_2293]["rows"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_2293] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_2293] EXCEPT
                !["kept"] =
                  handoff_handoffProtocol_db[handoff_handoffProtocol_d_2293][
                    "kept"
                  ]
                    + 1
            ]
      ]
    /\ handoff_handoffProtocol_released'
      := handoff_handoffProtocol_released
        \union {<<
          handoff_handoffProtocol_db[handoff_handoffProtocol_d_2293]["kept"], handoff_handoffProtocol_db[
            handoff_handoffProtocol_d_2293
          ][
            "rows"
          ][
            (handoff_handoffProtocol_db[handoff_handoffProtocol_d_2293]["kept"]
              + 1)
          ]
        >>}
    /\ handoff_handoffProtocol_reserved' := handoff_handoffProtocol_reserved
    /\ handoff_handoffProtocol_ghostsKept
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended

(*
  @type: (({ home: Str, row: Str, slot: Int, token: Str }) => Bool);
*)
handoff_handoffProtocol_mayOffer(handoff_handoffProtocol_k_586) ==
  (handoff_handoffProtocol_k_586 \in handoff_handoffProtocol_cleared
      /\ handoff_handoffProtocol_entered(handoff_handoffProtocol_k_586["token"]))
    /\ handoff_handoffProtocol_k_586["slot"]
      = Len(handoff_handoffProtocol_records)

(*
  @type: (({ home: Str, row: Str, slot: Int, token: Str }) => Bool);
*)
handoff_handoffProtocol_mayRetain(handoff_handoffProtocol_k_736) ==
  handoff_handoffProtocol_k_736 \in handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_k_736["slot"]
      \in DOMAIN handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_archive[handoff_handoffProtocol_k_736["slot"]]
      = handoff_handoffProtocol_k_736["row"]
    /\ handoff_handoffProtocol_entered(handoff_handoffProtocol_k_736["token"])
    /\ handoff_handoffProtocol_k_736["slot"]
      = Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_intent = handoff_handoffProtocol_k_736["row"]
    /\ handoff_handoffProtocol_bound(handoff_handoffProtocol_k_736["token"], handoff_handoffProtocol_k_736[
      "home"
    ])
    /\ (handoff_handoffProtocol_evidence(handoff_handoffProtocol_k_736["home"])
        = handoff_handoffProtocol_records
      \/ handoff_handoffProtocol_evidence(handoff_handoffProtocol_k_736["home"])
        = Append(handoff_handoffProtocol_records, handoff_handoffProtocol_k_736[
          "row"
        ]))

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_mayConfirm(handoff_handoffProtocol_t_1018, handoff_handoffProtocol_d_1018) ==
  handoff_handoffProtocol_entered(handoff_handoffProtocol_t_1018)
    /\ handoff_handoffProtocol_bound(handoff_handoffProtocol_t_1018, handoff_handoffProtocol_d_1018)
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["kept"]
      < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["rows"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["kept"]
      = Len(handoff_handoffProtocol_records) - 1
    /\ handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_1018)
      = SubSeq(handoff_handoffProtocol_records, (0 + 1), handoff_handoffProtocol_db[
        handoff_handoffProtocol_d_1018
      ][
        "kept"
      ])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["kept"]
      \in DOMAIN handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_archive[
      handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["kept"]
    ]
      = handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["rows"][
        (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["kept"] + 1)
      ]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["rows"][
      (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["kept"] + 1)
    ]
      = handoff_handoffProtocol_records[
        (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1018]["kept"] + 1)
      ]

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_mayRetainFound(handoff_handoffProtocol_t_872, handoff_handoffProtocol_d_872) ==
  handoff_handoffProtocol_bound(handoff_handoffProtocol_t_872, handoff_handoffProtocol_d_872)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["frozen"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["kept"]
      < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["rows"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["kept"]
      \in DOMAIN handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_archive[
      handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["kept"]
    ]
      = handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["rows"][
        (handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["kept"] + 1)
      ]
    /\ handoff_handoffProtocol_entered(handoff_handoffProtocol_t_872)
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["kept"]
      = Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_intent
      = handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["rows"][
        (handoff_handoffProtocol_db[handoff_handoffProtocol_d_872]["kept"] + 1)
      ]
    /\ handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_872)
      = handoff_handoffProtocol_records

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_recordsAreArchived ==
  handoff_handoffProtocol_archived(handoff_handoffProtocol_records)

(*
  @type: (() => Bool);
*)
q_init == handoff_handoffProtocol_init

(*
  @type: (() => Set({ home: Str, row: Str, slot: Int, token: Str }));
*)
handoff_handoffProtocol_TASKS ==
  {
    (LET (*
      @type: (() => Str);
    *)
    handoff_handoffProtocol_r ==
      handoff_handoffProtocol_quintTupledLambdaParam2377_2394[4]
    IN
    LET (*
      @type: (() => Int);
    *)
    handoff_handoffProtocol_s ==
      handoff_handoffProtocol_quintTupledLambdaParam2377_2394[3]
    IN
    LET (*
      @type: (() => Str);
    *)
    handoff_handoffProtocol_d ==
      handoff_handoffProtocol_quintTupledLambdaParam2377_2394[2]
    IN
    LET (*
      @type: (() => Str);
    *)
    handoff_handoffProtocol_t ==
      handoff_handoffProtocol_quintTupledLambdaParam2377_2394[1]
    IN
    [token |-> handoff_handoffProtocol_t,
      home |-> handoff_handoffProtocol_d,
      slot |-> handoff_handoffProtocol_s,
      row |-> handoff_handoffProtocol_r]):
      handoff_handoffProtocol_quintTupledLambdaParam2377_2394 \in
        handoff_handoffProtocol_BINDINGS
          \X handoff_handoffProtocol_DBS
          \X handoff_handoffProtocol_SLOTS
          \X handoff_handoffProtocol_ROWS
  }

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_mayHalt(handoff_handoffProtocol_d_1318, handoff_handoffProtocol_s_1318) ==
  handoff_handoffProtocol_s_1318 \in handoff_handoffProtocol_BINDINGS
    /\ handoff_handoffProtocol_s_1318 /= handoff_handoffProtocol_owner
    /\ ~(handoff_handoffProtocol_s_1318 \in handoff_handoffProtocol_spent)
    /\ ~handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_haltAccepts(handoff_handoffProtocol_d_1318)

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_certifyHandoff ==
  handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_intent = ""
    /\ handoff_handoffProtocol_witnessAccepts
    /\ ~(Len(handoff_handoffProtocol_records)
      \in DOMAIN handoff_handoffProtocol_archive)
    /\ handoff_handoffProtocol_cursor' := handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_certs'
      := handoff_handoffProtocol_certs
        \union {[gen |-> handoff_handoffProtocol_gen,
          prefix |-> handoff_handoffProtocol_records,
          heir |-> handoff_handoffProtocol_heir]}
    /\ handoff_handoffProtocol_witnessed'
      := (IF handoff_handoffProtocol_startsWith(handoff_handoffProtocol_records,
      handoff_handoffProtocol_witnessed)
      THEN handoff_handoffProtocol_records
      ELSE handoff_handoffProtocol_witnessed)
    /\ handoff_handoffProtocol_certificateDroppedReceipt'
      := (handoff_handoffProtocol_certificateDroppedReceipt
        \/ (\E handoff_handoffProtocol_x_1600 \in handoff_handoffProtocol_released:
          ~(handoff_handoffProtocol_x_1600[1]
              < Len(handoff_handoffProtocol_records)
            /\ handoff_handoffProtocol_records[
              (handoff_handoffProtocol_x_1600[1] + 1)
            ]
              = handoff_handoffProtocol_x_1600[2])))
    /\ handoff_handoffProtocol_certificateDroppedWitnessed'
      := (handoff_handoffProtocol_certificateDroppedWitnessed
        \/ ~(handoff_handoffProtocol_startsWith(handoff_handoffProtocol_records,
        handoff_handoffProtocol_witnessed)))
    /\ handoff_handoffProtocol_released' := handoff_handoffProtocol_released
    /\ handoff_handoffProtocol_reserved' := handoff_handoffProtocol_reserved
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended

(*
  @type: (({ gen: Int, heir: Str, prefix: Seq(Str) }, Str) => Bool);
*)
handoff_handoffProtocol_stage(handoff_handoffProtocol_c_1779, handoff_handoffProtocol_d_1779) ==
  handoff_handoffProtocol_claimable(handoff_handoffProtocol_c_1779)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1779]["made"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1779] =
            handoff_handoffProtocol_candidate(handoff_handoffProtocol_c_1779, handoff_handoffProtocol_d_1779)
      ]
    /\ handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen + 1
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_c_1779["heir"]
    /\ handoff_handoffProtocol_stopped' := FALSE
    /\ handoff_handoffProtocol_heir' := ""
    /\ handoff_handoffProtocol_spent'
      := handoff_handoffProtocol_spent
        \union {handoff_handoffProtocol_c_1779["heir"]}
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_d_1779
    /\ handoff_handoffProtocol_basis'
      := handoff_handoffProtocol_c_1779["prefix"]
    /\ handoff_handoffProtocol_records' := handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_intent' := handoff_handoffProtocol_intent
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_finish(handoff_handoffProtocol_d_1910) ==
  handoff_handoffProtocol_mayFinish(handoff_handoffProtocol_d_1910)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1910] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_1910] EXCEPT
                !["retired"] = FALSE
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_serving(handoff_handoffProtocol_t_235, handoff_handoffProtocol_d_235) ==
  (handoff_handoffProtocol_entered(handoff_handoffProtocol_t_235)
      /\ handoff_handoffProtocol_bound(handoff_handoffProtocol_t_235, handoff_handoffProtocol_d_235))
    /\ handoff_handoffProtocol_agrees(handoff_handoffProtocol_d_235)

(*
  @type: (({ home: Str, row: Str, slot: Int, token: Str }) => Bool);
*)
handoff_handoffProtocol_offer(handoff_handoffProtocol_k_642) ==
  handoff_handoffProtocol_mayOffer(handoff_handoffProtocol_k_642)
    /\ handoff_handoffProtocol_intent'
      := (IF handoff_handoffProtocol_intent = ""
      THEN handoff_handoffProtocol_k_642["row"]
      ELSE handoff_handoffProtocol_intent)
    /\ handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_stopped' := handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_heir' := handoff_handoffProtocol_heir
    /\ handoff_handoffProtocol_records' := handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_spent' := handoff_handoffProtocol_spent
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_basis' := handoff_handoffProtocol_basis
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_store ==
  handoff_handoffProtocol_intent /= ""
    /\ handoff_handoffProtocol_archive'
      := (IF Len(handoff_handoffProtocol_records)
        \in DOMAIN handoff_handoffProtocol_archive
      THEN handoff_handoffProtocol_archive
      ELSE LET (*
        @type: (() => (Int -> Str));
      *)
      __quint_var3 == handoff_handoffProtocol_archive
      IN
      LET (*@type: (() => Set(Int)); *) __quint_var4 == DOMAIN __quint_var3 IN
      [
        __quint_var5 \in
          {(Len(handoff_handoffProtocol_records))} \union __quint_var4 |->
          IF __quint_var5 = Len(handoff_handoffProtocol_records)
          THEN handoff_handoffProtocol_intent
          ELSE (__quint_var3)[__quint_var5]
      ])
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (({ home: Str, row: Str, slot: Int, token: Str }) => Bool);
*)
handoff_handoffProtocol_retain(handoff_handoffProtocol_k_789) ==
  handoff_handoffProtocol_mayRetain(handoff_handoffProtocol_k_789)
    /\ handoff_handoffProtocol_records'
      := Append(handoff_handoffProtocol_records, handoff_handoffProtocol_k_789[
        "row"
      ])
    /\ handoff_handoffProtocol_intent' := ""
    /\ handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_stopped' := handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_heir' := handoff_handoffProtocol_heir
    /\ handoff_handoffProtocol_spent' := handoff_handoffProtocol_spent
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_basis' := handoff_handoffProtocol_basis
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_confirm(handoff_handoffProtocol_t_1058, handoff_handoffProtocol_d_1058) ==
  handoff_handoffProtocol_mayConfirm(handoff_handoffProtocol_t_1058, handoff_handoffProtocol_d_1058)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1058] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_1058] EXCEPT
                !["kept"] =
                  handoff_handoffProtocol_db[handoff_handoffProtocol_d_1058][
                    "kept"
                  ]
                    + 1
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_settle ==
  handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_intent /= ""
    /\ (~(Len(handoff_handoffProtocol_records)
        \in DOMAIN handoff_handoffProtocol_archive)
      \/ handoff_handoffProtocol_archive[(Len(handoff_handoffProtocol_records))]
        = handoff_handoffProtocol_intent)
    /\ handoff_handoffProtocol_archive'
      := (LET (*
        @type: (() => (Int -> Str));
      *)
      __quint_var6 == handoff_handoffProtocol_archive
      IN
      LET (*@type: (() => Set(Int)); *) __quint_var7 == DOMAIN __quint_var6 IN
      [
        __quint_var8 \in
          {(Len(handoff_handoffProtocol_records))} \union __quint_var7 |->
          IF __quint_var8 = Len(handoff_handoffProtocol_records)
          THEN handoff_handoffProtocol_intent
          ELSE (__quint_var6)[__quint_var8]
      ])
    /\ handoff_handoffProtocol_records'
      := Append(handoff_handoffProtocol_records, handoff_handoffProtocol_intent)
    /\ handoff_handoffProtocol_intent' := ""
    /\ handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_stopped' := handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_heir' := handoff_handoffProtocol_heir
    /\ handoff_handoffProtocol_spent' := handoff_handoffProtocol_spent
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_basis' := handoff_handoffProtocol_basis
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_stranded ==
  (~handoff_handoffProtocol_stopped
      /\ handoff_handoffProtocol_db[handoff_handoffProtocol_winner]["retired"])
    /\ ~(handoff_handoffProtocol_haltAccepts(handoff_handoffProtocol_winner))

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_clone(handoff_handoffProtocol_d_1949, handoff_handoffProtocol_copy_1949) ==
  handoff_handoffProtocol_db[handoff_handoffProtocol_d_1949]["made"]
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_copy_1949]["made"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_copy_1949] =
            handoff_handoffProtocol_db[handoff_handoffProtocol_d_1949]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_retainFound(handoff_handoffProtocol_t_926, handoff_handoffProtocol_d_926) ==
  handoff_handoffProtocol_mayRetainFound(handoff_handoffProtocol_t_926, handoff_handoffProtocol_d_926)
    /\ handoff_handoffProtocol_records'
      := Append(handoff_handoffProtocol_records, handoff_handoffProtocol_intent)
    /\ handoff_handoffProtocol_intent' := ""
    /\ handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_stopped' := handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_heir' := handoff_handoffProtocol_heir
    /\ handoff_handoffProtocol_spent' := handoff_handoffProtocol_spent
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_basis' := handoff_handoffProtocol_basis
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Int, Int) => Bool);
*)
handoff_handoffProtocol_primaryRollback(handoff_handoffProtocol_d_2044, handoff_handoffProtocol_rows_2044,
handoff_handoffProtocol_kept_2044) ==
  handoff_handoffProtocol_db[handoff_handoffProtocol_d_2044]["made"]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2044]["born"]
      <= handoff_handoffProtocol_kept_2044
    /\ handoff_handoffProtocol_kept_2044 <= handoff_handoffProtocol_rows_2044
    /\ handoff_handoffProtocol_rows_2044
      <= Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_2044]["rows"])
    /\ handoff_handoffProtocol_kept_2044
      <= handoff_handoffProtocol_db[handoff_handoffProtocol_d_2044]["kept"]
    /\ (handoff_handoffProtocol_rows_2044
        < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_2044]["rows"])
      \/ handoff_handoffProtocol_kept_2044
        < handoff_handoffProtocol_db[handoff_handoffProtocol_d_2044]["kept"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_2044] =
            [
              [
                [
                  [
                    handoff_handoffProtocol_db[handoff_handoffProtocol_d_2044] EXCEPT
                      !["rows"] =
                        SubSeq(handoff_handoffProtocol_db[
                          handoff_handoffProtocol_d_2044
                        ][
                          "rows"
                        ], (0 + 1), handoff_handoffProtocol_rows_2044)
                  ] EXCEPT
                    !["kept"] = handoff_handoffProtocol_kept_2044
                ] EXCEPT
                  !["retired"] = FALSE
              ] EXCEPT
                !["frozen"] = FALSE
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (({ gen: Int, heir: Str, prefix: Seq(Str) }, Str) => Bool);
*)
handoff_handoffProtocol_stageOnly(handoff_handoffProtocol_c_1820, handoff_handoffProtocol_d_1820) ==
  handoff_handoffProtocol_c_1820 \in handoff_handoffProtocol_certs
    /\ handoff_handoffProtocol_archived(handoff_handoffProtocol_c_1820["prefix"])
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1820]["made"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1820] =
            handoff_handoffProtocol_candidate(handoff_handoffProtocol_c_1820, handoff_handoffProtocol_d_1820)
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_deadline ==
  ~handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_ended' := TRUE
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Int) => Bool);
*)
handoff_handoffProtocol_authorityRollback(handoff_handoffProtocol_keep_2101) ==
  handoff_handoffProtocol_keep_2101 >= 0
    /\ handoff_handoffProtocol_keep_2101 < Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_records'
      := SubSeq(handoff_handoffProtocol_records, (0 + 1), handoff_handoffProtocol_keep_2101)
    /\ handoff_handoffProtocol_intent' := ""
    /\ handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_stopped' := handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_heir' := handoff_handoffProtocol_heir
    /\ handoff_handoffProtocol_spent' := handoff_handoffProtocol_spent
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_basis' := handoff_handoffProtocol_basis
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Int) => Bool);
*)
handoff_handoffProtocol_archiveLoss(handoff_handoffProtocol_slot_2350) ==
  handoff_handoffProtocol_slot_2350 \in DOMAIN handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_archive'
      := [
        handoff_handoffProtocol_k_2333 \in
          DOMAIN handoff_handoffProtocol_archive
            \ {handoff_handoffProtocol_slot_2350} |->
          handoff_handoffProtocol_archive[handoff_handoffProtocol_k_2333]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Int) => Bool);
*)
handoff_handoffProtocol_restoreBoth(handoff_handoffProtocol_d_2210, handoff_handoffProtocol_keep_2210) ==
  handoff_handoffProtocol_d_2210 = handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_keep_2210
      >= handoff_handoffProtocol_db[handoff_handoffProtocol_d_2210]["born"]
    /\ handoff_handoffProtocol_keep_2210 < Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2210]["made"]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2210]["writer"]
      = handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_records'
      := SubSeq(handoff_handoffProtocol_records, (0 + 1), handoff_handoffProtocol_keep_2210)
    /\ handoff_handoffProtocol_intent' := ""
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_2210] =
            [
              [
                handoff_handoffProtocol_db[handoff_handoffProtocol_d_2210] EXCEPT
                  !["rows"] =
                    SubSeq(handoff_handoffProtocol_db[
                      handoff_handoffProtocol_d_2210
                    ][
                      "rows"
                    ], (0 + 1), handoff_handoffProtocol_keep_2210)
              ] EXCEPT
                !["kept"] =
                  IF handoff_handoffProtocol_db[handoff_handoffProtocol_d_2210][
                    "kept"
                  ]
                    < handoff_handoffProtocol_keep_2210
                  THEN handoff_handoffProtocol_db[
                    handoff_handoffProtocol_d_2210
                  ][
                    "kept"
                  ]
                  ELSE handoff_handoffProtocol_keep_2210
            ]
      ]
    /\ handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_stopped' := handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_heir' := handoff_handoffProtocol_heir
    /\ handoff_handoffProtocol_spent' := handoff_handoffProtocol_spent
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_basis' := handoff_handoffProtocol_basis
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_certifyLive ==
  ~handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_witnessAccepts
    /\ handoff_handoffProtocol_cursor' := handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_certs' := handoff_handoffProtocol_certs
    /\ handoff_handoffProtocol_witnessed'
      := (IF handoff_handoffProtocol_startsWith(handoff_handoffProtocol_records,
      handoff_handoffProtocol_witnessed)
      THEN handoff_handoffProtocol_records
      ELSE handoff_handoffProtocol_witnessed)
    /\ handoff_handoffProtocol_certificateDroppedReceipt'
      := handoff_handoffProtocol_certificateDroppedReceipt
    /\ handoff_handoffProtocol_certificateDroppedWitnessed'
      := handoff_handoffProtocol_certificateDroppedWitnessed
    /\ handoff_handoffProtocol_released' := handoff_handoffProtocol_released
    /\ handoff_handoffProtocol_reserved' := handoff_handoffProtocol_reserved
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_witnessRollback ==
  handoff_handoffProtocol_cursor' := <<>>
    /\ handoff_handoffProtocol_certs' := handoff_handoffProtocol_certs
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_halt(handoff_handoffProtocol_d_1392, handoff_handoffProtocol_s_1392) ==
  handoff_handoffProtocol_mayHalt(handoff_handoffProtocol_d_1392, handoff_handoffProtocol_s_1392)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1392] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_1392] EXCEPT
                !["retired"] = TRUE
            ]
      ]
    /\ handoff_handoffProtocol_stopped' := TRUE
    /\ handoff_handoffProtocol_heir' := handoff_handoffProtocol_s_1392
    /\ handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_records' := handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_intent' := handoff_handoffProtocol_intent
    /\ handoff_handoffProtocol_spent' := handoff_handoffProtocol_spent
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_basis' := handoff_handoffProtocol_basis
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str, Str) => Bool);
*)
handoff_handoffProtocol_mayReserve(handoff_handoffProtocol_t_425, handoff_handoffProtocol_d_425,
handoff_handoffProtocol_r_425) ==
  handoff_handoffProtocol_serving(handoff_handoffProtocol_t_425, handoff_handoffProtocol_d_425)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_425]["frozen"])
    /\ ~handoff_handoffProtocol_ended
    /\ ~(handoff_handoffProtocol_holds(handoff_handoffProtocol_db[
      handoff_handoffProtocol_d_425
    ][
      "rows"
    ], handoff_handoffProtocol_r_425))

(*
  @type: (() => Set(<<Str, Str>>));
*)
handoff_handoffProtocol_servers ==
  {
    handoff_handoffProtocol_w_2615 \in handoff_handoffProtocol_WRITERS:
      handoff_handoffProtocol_serving(handoff_handoffProtocol_w_2615[1], handoff_handoffProtocol_w_2615[
        2
      ])
  }

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_mayClear(handoff_handoffProtocol_t_515, handoff_handoffProtocol_d_515) ==
  handoff_handoffProtocol_serving(handoff_handoffProtocol_t_515, handoff_handoffProtocol_d_515)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_515]["frozen"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_515]["kept"]
      < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_515]["rows"])
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_515]["kept"]
      \in DOMAIN handoff_handoffProtocol_archive)

(*
  @type: ((Str, Str, Int) => Bool);
*)
handoff_handoffProtocol_mayRelease(handoff_handoffProtocol_t_1082, handoff_handoffProtocol_d_1082,
handoff_handoffProtocol_slot_1082) ==
  (handoff_handoffProtocol_serving(handoff_handoffProtocol_t_1082, handoff_handoffProtocol_d_1082)
      /\ handoff_handoffProtocol_slot_1082 >= 0)
    /\ handoff_handoffProtocol_slot_1082
      < handoff_handoffProtocol_db[handoff_handoffProtocol_d_1082]["kept"]

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_haltInterrupted(handoff_handoffProtocol_d_1426, handoff_handoffProtocol_s_1426) ==
  handoff_handoffProtocol_mayHalt(handoff_handoffProtocol_d_1426, handoff_handoffProtocol_s_1426)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1426] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_1426] EXCEPT
                !["retired"] = TRUE
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_freeze(handoff_handoffProtocol_t_1175, handoff_handoffProtocol_d_1175) ==
  handoff_handoffProtocol_serving(handoff_handoffProtocol_t_1175, handoff_handoffProtocol_d_1175)
    /\ handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1175]["kept"]
      = Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1175]["rows"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1175] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_1175] EXCEPT
                !["frozen"] = TRUE
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_workerAny ==
  \E handoff_handoffProtocol_k \in handoff_handoffProtocol_TASKS:
    handoff_handoffProtocol_offer(handoff_handoffProtocol_k)
      \/ handoff_handoffProtocol_retain(handoff_handoffProtocol_k)
      \/ handoff_handoffProtocol_retainFound(handoff_handoffProtocol_k["token"],
      handoff_handoffProtocol_k["home"])

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_stageAny ==
  \E handoff_handoffProtocol_c \in handoff_handoffProtocol_certs:
    \E handoff_handoffProtocol_d \in handoff_handoffProtocol_DBS:
      handoff_handoffProtocol_stage(handoff_handoffProtocol_c, handoff_handoffProtocol_d)
        \/ handoff_handoffProtocol_stageOnly(handoff_handoffProtocol_c, handoff_handoffProtocol_d)

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_finishAny ==
  \E handoff_handoffProtocol_d \in handoff_handoffProtocol_DBS:
    handoff_handoffProtocol_finish(handoff_handoffProtocol_d)

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_sourceNeverStranded == ~handoff_handoffProtocol_stranded

(*
  @type: ((Str, Str, Str) => Bool);
*)
handoff_handoffProtocol_reserve(handoff_handoffProtocol_t_477, handoff_handoffProtocol_d_477,
handoff_handoffProtocol_r_477) ==
  handoff_handoffProtocol_mayReserve(handoff_handoffProtocol_t_477, handoff_handoffProtocol_d_477,
    handoff_handoffProtocol_r_477)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_477] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_477] EXCEPT
                !["rows"] =
                  Append(handoff_handoffProtocol_db[
                    handoff_handoffProtocol_d_477
                  ][
                    "rows"
                  ], handoff_handoffProtocol_r_477)
            ]
      ]
    /\ handoff_handoffProtocol_reserved'
      := handoff_handoffProtocol_reserved \union {handoff_handoffProtocol_r_477}
    /\ handoff_handoffProtocol_released' := handoff_handoffProtocol_released
    /\ handoff_handoffProtocol_ghostsKept
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_clear(handoff_handoffProtocol_t_566, handoff_handoffProtocol_d_566) ==
  handoff_handoffProtocol_mayClear(handoff_handoffProtocol_t_566, handoff_handoffProtocol_d_566)
    /\ handoff_handoffProtocol_cleared'
      := handoff_handoffProtocol_cleared
        \union {[token |-> handoff_handoffProtocol_t_566,
          home |-> handoff_handoffProtocol_d_566,
          slot |->
            handoff_handoffProtocol_db[handoff_handoffProtocol_d_566]["kept"],
          row |->
            handoff_handoffProtocol_db[handoff_handoffProtocol_d_566]["rows"][
              (handoff_handoffProtocol_db[handoff_handoffProtocol_d_566]["kept"]
                + 1)
            ]]}
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str, Int) => Bool);
*)
handoff_handoffProtocol_release(handoff_handoffProtocol_t_1128, handoff_handoffProtocol_d_1128,
handoff_handoffProtocol_slot_1128) ==
  handoff_handoffProtocol_mayRelease(handoff_handoffProtocol_t_1128, handoff_handoffProtocol_d_1128,
    handoff_handoffProtocol_slot_1128)
    /\ handoff_handoffProtocol_released'
      := handoff_handoffProtocol_released
        \union {<<
          handoff_handoffProtocol_slot_1128, handoff_handoffProtocol_db[
            handoff_handoffProtocol_d_1128
          ][
            "rows"
          ][
            (handoff_handoffProtocol_slot_1128 + 1)
          ]
        >>}
    /\ handoff_handoffProtocol_reserved' := handoff_handoffProtocol_reserved
    /\ handoff_handoffProtocol_ghostsKept
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_servingKeepsReleased ==
  \A handoff_handoffProtocol_w_2918 \in handoff_handoffProtocol_servers:
    \A handoff_handoffProtocol_x_2916 \in handoff_handoffProtocol_released:
      handoff_handoffProtocol_x_2916[1]
          < handoff_handoffProtocol_db[handoff_handoffProtocol_w_2918[2]][
            "kept"
          ]
        /\ handoff_handoffProtocol_db[handoff_handoffProtocol_w_2918[2]]["rows"][
          (handoff_handoffProtocol_x_2916[1] + 1)
        ]
          = handoff_handoffProtocol_x_2916[2]

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_haltAny ==
  \E handoff_handoffProtocol_d \in handoff_handoffProtocol_DBS:
    \E handoff_handoffProtocol_s \in handoff_handoffProtocol_BINDINGS:
      handoff_handoffProtocol_halt(handoff_handoffProtocol_d, handoff_handoffProtocol_s)
        \/ handoff_handoffProtocol_haltInterrupted(handoff_handoffProtocol_d, handoff_handoffProtocol_s)

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_oneReleasingWriter ==
  Cardinality((handoff_handoffProtocol_servers)) <= 1
    /\ (\A handoff_handoffProtocol_w_2642 \in handoff_handoffProtocol_servers:
      (handoff_handoffProtocol_w_2642[1] = handoff_handoffProtocol_owner
          /\ handoff_handoffProtocol_w_2642[2] = handoff_handoffProtocol_winner)
        /\ handoff_handoffProtocol_evidence(handoff_handoffProtocol_w_2642[2])
          = handoff_handoffProtocol_records)

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_fencedWriterIsIdle ==
  (\A handoff_handoffProtocol_w_2723 \in handoff_handoffProtocol_WRITERS:
      LET (*
        @type: (() => Bool);
      *)
      handoff_handoffProtocol_live ==
        (handoff_handoffProtocol_w_2723[1] = handoff_handoffProtocol_owner
            /\ ~handoff_handoffProtocol_stopped)
          /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_w_2723[2]][
            "retired"
          ])
      IN
      (handoff_handoffProtocol_mayClear(handoff_handoffProtocol_w_2723[1], handoff_handoffProtocol_w_2723[
          2
        ])
          => handoff_handoffProtocol_live)
        /\ (handoff_handoffProtocol_mayRetainFound(handoff_handoffProtocol_w_2723[
          1
        ], handoff_handoffProtocol_w_2723[2])
          => handoff_handoffProtocol_live)
        /\ (handoff_handoffProtocol_mayConfirm(handoff_handoffProtocol_w_2723[1],
        handoff_handoffProtocol_w_2723[2])
          => handoff_handoffProtocol_live)
        /\ (\A handoff_handoffProtocol_r_2705 \in handoff_handoffProtocol_ROWS:
          handoff_handoffProtocol_mayReserve(handoff_handoffProtocol_w_2723[1], handoff_handoffProtocol_w_2723[
            2
          ], handoff_handoffProtocol_r_2705)
            => handoff_handoffProtocol_live)
        /\ (\A handoff_handoffProtocol_slot_2719 \in handoff_handoffProtocol_SLOTS:
          handoff_handoffProtocol_mayRelease(handoff_handoffProtocol_w_2723[1], handoff_handoffProtocol_w_2723[
            2
          ], handoff_handoffProtocol_slot_2719)
            => handoff_handoffProtocol_live))
    /\ (\A handoff_handoffProtocol_k_2759 \in handoff_handoffProtocol_TASKS:
      (handoff_handoffProtocol_mayOffer(handoff_handoffProtocol_k_2759)
          => handoff_handoffProtocol_k_2759["token"]
              = handoff_handoffProtocol_owner
            /\ ~handoff_handoffProtocol_stopped)
        /\ (handoff_handoffProtocol_mayRetain(handoff_handoffProtocol_k_2759)
          => (handoff_handoffProtocol_k_2759["token"]
                = handoff_handoffProtocol_owner
              /\ ~handoff_handoffProtocol_stopped)
            /\ ~(handoff_handoffProtocol_db[
              handoff_handoffProtocol_k_2759["home"]
            ][
              "retired"
            ])))

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_writerAny ==
  \E handoff_handoffProtocol_t \in handoff_handoffProtocol_BINDINGS:
    \E handoff_handoffProtocol_d \in handoff_handoffProtocol_DBS:
      \E handoff_handoffProtocol_r \in handoff_handoffProtocol_ROWS:
        \E handoff_handoffProtocol_slot \in handoff_handoffProtocol_SLOTS:
          handoff_handoffProtocol_reserve(handoff_handoffProtocol_t, handoff_handoffProtocol_d,
            handoff_handoffProtocol_r)
            \/ handoff_handoffProtocol_clear(handoff_handoffProtocol_t, handoff_handoffProtocol_d)
            \/ handoff_handoffProtocol_confirm(handoff_handoffProtocol_t, handoff_handoffProtocol_d)
            \/ handoff_handoffProtocol_release(handoff_handoffProtocol_t, handoff_handoffProtocol_d,
            handoff_handoffProtocol_slot)
            \/ handoff_handoffProtocol_freeze(handoff_handoffProtocol_t, handoff_handoffProtocol_d)

(*
  @type: (() => Bool);
*)
q_inv ==
  ((((((((((((((handoff_handoffProtocol_oneReleasingWriter
                                /\ handoff_handoffProtocol_fencedWriterIsIdle)
                              /\ handoff_handoffProtocol_staleDatabasesAreRetired)
                            /\ handoff_handoffProtocol_successorStartsFromCertificate)
                          /\ handoff_handoffProtocol_releasedIsRecorded)
                        /\ handoff_handoffProtocol_recordsAreArchived)
                      /\ handoff_handoffProtocol_servingKeepsReleased)
                    /\ handoff_handoffProtocol_reservedIsKept)
                  /\ handoff_handoffProtocol_certificateCoversReservations)
                /\ handoff_handoffProtocol_witnessedIsKept)
              /\ handoff_handoffProtocol_certificateKeepsReleased)
            /\ handoff_handoffProtocol_certificateKeepsWitnessed)
          /\ handoff_handoffProtocol_generationsAreCounted)
        /\ handoff_handoffProtocol_retainedOnce)
      /\ handoff_handoffProtocol_sourceNeverStranded)

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_step ==
  handoff_handoffProtocol_writerAny
    \/ handoff_handoffProtocol_workerAny
    \/ handoff_handoffProtocol_store
    \/ handoff_handoffProtocol_haltAny
    \/ handoff_handoffProtocol_settle
    \/ handoff_handoffProtocol_certifyLive
    \/ handoff_handoffProtocol_certifyHandoff
    \/ handoff_handoffProtocol_stageAny
    \/ handoff_handoffProtocol_finishAny
    \/ handoff_handoffProtocol_deadline

(*
  @type: (() => Bool);
*)
q_step == handoff_handoffProtocol_step

================================================================================
