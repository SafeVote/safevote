-------------------------------- MODULE handoff --------------------------------

EXTENDS Integers, Sequences, FiniteSets, TLC, Apalache, Variants

(*
  @type: ((Str, Str, Int, Str) => { home: Str, row: Str, slot: Int, token: Str });
*)
task(t_3270, d_3270, slot_3270, r_3270) ==
  [token |-> t_3270, home |-> d_3270, slot |-> slot_3270, row |-> r_3270]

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
    @type: (Str -> { born: Int, frozen: Bool, instance: Str, kept: Int, latched: Bool, made: Bool, retired: Bool, rows: Seq(Str), writer: Str });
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
    @type: Bool;
  *)
  handoff_handoffProtocol_carried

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
handoff_handoffProtocol_startsWith(handoff_handoffProtocol_longer_159, handoff_handoffProtocol_shorter_159) ==
  Len(handoff_handoffProtocol_shorter_159)
      <= Len(handoff_handoffProtocol_longer_159)
    /\ (\A handoff_handoffProtocol_i_156 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var1 == DOMAIN handoff_handoffProtocol_shorter_159
    IN
    IF __quint_var1 = {}
    THEN {}
    ELSE (__quint_var1 \union {0})
      \ {(Len(handoff_handoffProtocol_shorter_159))}:
      handoff_handoffProtocol_shorter_159[(handoff_handoffProtocol_i_156 + 1)]
        = handoff_handoffProtocol_longer_159[
          (handoff_handoffProtocol_i_156 + 1)
        ])

(*
  @type: (({ gen: Int, heir: Str, prefix: Seq(Str) }, Str) => { born: Int, frozen: Bool, instance: Str, kept: Int, latched: Bool, made: Bool, retired: Bool, rows: Seq(Str), writer: Str });
*)
handoff_handoffProtocol_candidate(handoff_handoffProtocol_c_1786, handoff_handoffProtocol_d_1786) ==
  [made |-> TRUE,
    writer |-> handoff_handoffProtocol_c_1786["heir"],
    instance |-> handoff_handoffProtocol_d_1786,
    retired |-> TRUE,
    frozen |-> FALSE,
    latched |-> FALSE,
    rows |-> handoff_handoffProtocol_c_1786["prefix"],
    kept |-> Len(handoff_handoffProtocol_c_1786["prefix"]),
    born |-> Len(handoff_handoffProtocol_c_1786["prefix"])]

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
  @type: (() => { born: Int, frozen: Bool, instance: Str, kept: Int, latched: Bool, made: Bool, retired: Bool, rows: Seq(Str), writer: Str });
*)
handoff_handoffProtocol_NO_DB ==
  [made |-> FALSE,
    writer |-> "",
    instance |-> "",
    retired |-> FALSE,
    frozen |-> FALSE,
    latched |-> FALSE,
    rows |-> <<>>,
    kept |-> 0,
    born |-> 0]

(*
  @type: ((Seq(Str), Str) => Bool);
*)
handoff_handoffProtocol_holds(handoff_handoffProtocol_rows_132, handoff_handoffProtocol_r_132) ==
  \E handoff_handoffProtocol_i_130 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var2 == DOMAIN handoff_handoffProtocol_rows_132
  IN
  IF __quint_var2 = {}
  THEN {}
  ELSE (__quint_var2 \union {0}) \ {(Len(handoff_handoffProtocol_rows_132))}:
    handoff_handoffProtocol_rows_132[(handoff_handoffProtocol_i_130 + 1)]
      = handoff_handoffProtocol_r_132

(*
  @type: (() => Set(Str));
*)
handoff_handoffProtocol_ROWS == { "r1", "r2", "r3" }

(*
  @type: ((Str) => Seq(Str));
*)
handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_177) ==
  SubSeq(handoff_handoffProtocol_db[handoff_handoffProtocol_d_177]["rows"], (0
    + 1), handoff_handoffProtocol_db[handoff_handoffProtocol_d_177]["kept"])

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
handoff_handoffProtocol_archived(handoff_handoffProtocol_rows_263) ==
  \A handoff_handoffProtocol_i_261 \in LET (*
    @type: (() => Set(Int));
  *)
  __quint_var0 == DOMAIN handoff_handoffProtocol_rows_263
  IN
  IF __quint_var0 = {}
  THEN {}
  ELSE (__quint_var0 \union {0}) \ {(Len(handoff_handoffProtocol_rows_263))}:
    handoff_handoffProtocol_i_261 \in DOMAIN handoff_handoffProtocol_archive
      /\ handoff_handoffProtocol_archive[handoff_handoffProtocol_i_261]
        = handoff_handoffProtocol_rows_263[(handoff_handoffProtocol_i_261 + 1)]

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
handoff_handoffProtocol_mayFinish(handoff_handoffProtocol_d_1965) ==
  handoff_handoffProtocol_gen > 1
    /\ ~handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_records = handoff_handoffProtocol_basis
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1965]["made"]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1965]["instance"]
      = handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1965]["writer"]
      = handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1965]["retired"]
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1965]["frozen"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1965]["rows"]
      = handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1965]["kept"]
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
        handoff_handoffProtocol_d_370 \in handoff_handoffProtocol_DBS |->
          IF handoff_handoffProtocol_d_370 = handoff_handoffProtocol_HOME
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
    /\ handoff_handoffProtocol_carried = FALSE
    /\ handoff_handoffProtocol_released = {}
    /\ handoff_handoffProtocol_reserved = {}
    /\ handoff_handoffProtocol_witnessed = <<>>
    /\ handoff_handoffProtocol_certificateDroppedReceipt = FALSE
    /\ handoff_handoffProtocol_certificateDroppedWitnessed = FALSE

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_entered(handoff_handoffProtocol_t_188) ==
  handoff_handoffProtocol_owner = handoff_handoffProtocol_t_188
    /\ ~handoff_handoffProtocol_stopped

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_bound(handoff_handoffProtocol_t_215, handoff_handoffProtocol_d_215) ==
  (handoff_handoffProtocol_db[handoff_handoffProtocol_d_215]["made"]
      /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_215]["writer"]
        = handoff_handoffProtocol_t_215)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_215]["retired"])

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_releasedIsRecorded ==
  \A handoff_handoffProtocol_x_3029 \in handoff_handoffProtocol_released:
    handoff_handoffProtocol_x_3029[1] < Len(handoff_handoffProtocol_records)
      /\ handoff_handoffProtocol_records[
        (handoff_handoffProtocol_x_3029[1] + 1)
      ]
        = handoff_handoffProtocol_x_3029[2]

(*
  @type: (() => Set(<<Str, Str>>));
*)
handoff_handoffProtocol_WRITERS ==
  handoff_handoffProtocol_BINDINGS \X handoff_handoffProtocol_DBS

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_reservedIsKept ==
  \A handoff_handoffProtocol_r_3092 \in handoff_handoffProtocol_reserved:
    handoff_handoffProtocol_holds(handoff_handoffProtocol_records, handoff_handoffProtocol_r_3092)
      \/ (handoff_handoffProtocol_db[handoff_handoffProtocol_winner]["writer"]
          = handoff_handoffProtocol_owner
        /\ handoff_handoffProtocol_holds(handoff_handoffProtocol_db[
          handoff_handoffProtocol_winner
        ][
          "rows"
        ], handoff_handoffProtocol_r_3092))

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_staleDatabasesAreRetired ==
  \A handoff_handoffProtocol_d_2940 \in handoff_handoffProtocol_DBS:
    handoff_handoffProtocol_db[handoff_handoffProtocol_d_2940]["made"]
      /\ ((handoff_handoffProtocol_db[handoff_handoffProtocol_d_2940]["writer"]
            /= handoff_handoffProtocol_owner
          \/ handoff_handoffProtocol_stopped)
        \/ handoff_handoffProtocol_d_2940 /= handoff_handoffProtocol_winner)
      => handoff_handoffProtocol_db[handoff_handoffProtocol_d_2940]["retired"]

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_certificateCoversReservations ==
  \A handoff_handoffProtocol_c_3114 \in handoff_handoffProtocol_certs:
    handoff_handoffProtocol_stopped
      /\ handoff_handoffProtocol_c_3114["gen"] = handoff_handoffProtocol_gen
      => (\A handoff_handoffProtocol_r_3111 \in handoff_handoffProtocol_reserved:
        handoff_handoffProtocol_holds(handoff_handoffProtocol_c_3114["prefix"], handoff_handoffProtocol_r_3111))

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
  (\A handoff_handoffProtocol_d_2992 \in handoff_handoffProtocol_DBS:
      handoff_handoffProtocol_db[handoff_handoffProtocol_d_2992]["made"]
        /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2992]["writer"]
          /= handoff_handoffProtocol_FIRST
        => (\E handoff_handoffProtocol_c_2989 \in handoff_handoffProtocol_certs:
          handoff_handoffProtocol_c_2989["heir"]
              = handoff_handoffProtocol_db[handoff_handoffProtocol_d_2992][
                "writer"
              ]
            /\ handoff_handoffProtocol_startsWith(handoff_handoffProtocol_db[
              handoff_handoffProtocol_d_2992
            ][
              "rows"
            ], handoff_handoffProtocol_c_2989["prefix"])
            /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2992][
              "kept"
            ]
              >= Len(handoff_handoffProtocol_c_2989["prefix"])))
    /\ (\A handoff_handoffProtocol_c_3007 \in handoff_handoffProtocol_certs:
      handoff_handoffProtocol_startsWith(handoff_handoffProtocol_records, handoff_handoffProtocol_c_3007[
          "prefix"
        ])
        /\ handoff_handoffProtocol_startsWith(handoff_handoffProtocol_witnessed,
        handoff_handoffProtocol_c_3007["prefix"]))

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
  (\A handoff_handoffProtocol_i_3169 \in LET (*
      @type: (() => Set(Int));
    *)
    __quint_var9 == DOMAIN handoff_handoffProtocol_records
    IN
    IF __quint_var9 = {}
    THEN {}
    ELSE (__quint_var9 \union {0}) \ {(Len(handoff_handoffProtocol_records))}:
      \A handoff_handoffProtocol_j_3167 \in LET (*
        @type: (() => Set(Int));
      *)
      __quint_var10 == DOMAIN handoff_handoffProtocol_records
      IN
      IF __quint_var10 = {}
      THEN {}
      ELSE (__quint_var10 \union {0}) \ {(Len(handoff_handoffProtocol_records))}:
        handoff_handoffProtocol_records[(handoff_handoffProtocol_i_3169 + 1)]
          = handoff_handoffProtocol_records[
            (handoff_handoffProtocol_j_3167 + 1)
          ]
          => handoff_handoffProtocol_i_3169 = handoff_handoffProtocol_j_3167)
    /\ (handoff_handoffProtocol_intent = ""
      \/ ~(handoff_handoffProtocol_holds(handoff_handoffProtocol_records, handoff_handoffProtocol_intent)))

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_haltAccepts(handoff_handoffProtocol_d_1353) ==
  handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["made"]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["writer"]
      = handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["instance"]
      = handoff_handoffProtocol_winner
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["frozen"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["kept"]
      <= Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_1353)
      = SubSeq(handoff_handoffProtocol_records, (0 + 1), handoff_handoffProtocol_db[
        handoff_handoffProtocol_d_1353
      ][
        "kept"
      ])
    /\ (Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["rows"])
        = handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["kept"]
      \/ (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["kept"]
          = Len(handoff_handoffProtocol_records)
        /\ Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353][
          "rows"
        ])
          = handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["kept"]
            + 1
        /\ handoff_handoffProtocol_intent /= ""
        /\ handoff_handoffProtocol_intent
          = handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["rows"][
            (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1353]["kept"]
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
handoff_handoffProtocol_claimable(handoff_handoffProtocol_c_1750) ==
  handoff_handoffProtocol_c_1750 \in handoff_handoffProtocol_certs
    /\ handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_c_1750["gen"] = handoff_handoffProtocol_gen
    /\ handoff_handoffProtocol_c_1750["heir"] = handoff_handoffProtocol_heir
    /\ handoff_handoffProtocol_c_1750["prefix"]
      = handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_intent = ""
    /\ handoff_handoffProtocol_archived(handoff_handoffProtocol_c_1750["prefix"])
    /\ ~(Len(handoff_handoffProtocol_c_1750["prefix"])
      \in DOMAIN handoff_handoffProtocol_archive)

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_agrees(handoff_handoffProtocol_d_224) ==
  handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_224)
    = handoff_handoffProtocol_records

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_directRelease(handoff_handoffProtocol_d_2409) ==
  handoff_handoffProtocol_db[handoff_handoffProtocol_d_2409]["made"]
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_2409]["retired"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2409]["kept"]
      < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_2409]["rows"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_2409] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_2409] EXCEPT
                !["kept"] =
                  handoff_handoffProtocol_db[handoff_handoffProtocol_d_2409][
                    "kept"
                  ]
                    + 1
            ]
      ]
    /\ handoff_handoffProtocol_released'
      := handoff_handoffProtocol_released
        \union {<<
          handoff_handoffProtocol_db[handoff_handoffProtocol_d_2409]["kept"], handoff_handoffProtocol_db[
            handoff_handoffProtocol_d_2409
          ][
            "rows"
          ][
            (handoff_handoffProtocol_db[handoff_handoffProtocol_d_2409]["kept"]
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried

(*
  @type: (({ home: Str, row: Str, slot: Int, token: Str }) => Bool);
*)
handoff_handoffProtocol_mayOffer(handoff_handoffProtocol_k_604) ==
  (handoff_handoffProtocol_k_604 \in handoff_handoffProtocol_cleared
      /\ handoff_handoffProtocol_entered(handoff_handoffProtocol_k_604["token"]))
    /\ handoff_handoffProtocol_k_604["slot"]
      = Len(handoff_handoffProtocol_records)

(*
  @type: (({ home: Str, row: Str, slot: Int, token: Str }) => Bool);
*)
handoff_handoffProtocol_mayRetain(handoff_handoffProtocol_k_760) ==
  handoff_handoffProtocol_k_760 \in handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_k_760["slot"]
      \in DOMAIN handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_archive[handoff_handoffProtocol_k_760["slot"]]
      = handoff_handoffProtocol_k_760["row"]
    /\ handoff_handoffProtocol_entered(handoff_handoffProtocol_k_760["token"])
    /\ handoff_handoffProtocol_k_760["slot"]
      = Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_intent = handoff_handoffProtocol_k_760["row"]
    /\ handoff_handoffProtocol_bound(handoff_handoffProtocol_k_760["token"], handoff_handoffProtocol_k_760[
      "home"
    ])
    /\ (handoff_handoffProtocol_evidence(handoff_handoffProtocol_k_760["home"])
        = handoff_handoffProtocol_records
      \/ handoff_handoffProtocol_evidence(handoff_handoffProtocol_k_760["home"])
        = Append(handoff_handoffProtocol_records, handoff_handoffProtocol_k_760[
          "row"
        ]))

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_mayConfirm(handoff_handoffProtocol_t_1048, handoff_handoffProtocol_d_1048) ==
  handoff_handoffProtocol_entered(handoff_handoffProtocol_t_1048)
    /\ handoff_handoffProtocol_bound(handoff_handoffProtocol_t_1048, handoff_handoffProtocol_d_1048)
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["kept"]
      < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["rows"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["kept"]
      = Len(handoff_handoffProtocol_records) - 1
    /\ handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_1048)
      = SubSeq(handoff_handoffProtocol_records, (0 + 1), handoff_handoffProtocol_db[
        handoff_handoffProtocol_d_1048
      ][
        "kept"
      ])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["kept"]
      \in DOMAIN handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_archive[
      handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["kept"]
    ]
      = handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["rows"][
        (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["kept"] + 1)
      ]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["rows"][
      (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["kept"] + 1)
    ]
      = handoff_handoffProtocol_records[
        (handoff_handoffProtocol_db[handoff_handoffProtocol_d_1048]["kept"] + 1)
      ]

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_mayRetainFound(handoff_handoffProtocol_t_899, handoff_handoffProtocol_d_899) ==
  handoff_handoffProtocol_bound(handoff_handoffProtocol_t_899, handoff_handoffProtocol_d_899)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["frozen"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["kept"]
      < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["rows"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["kept"]
      \in DOMAIN handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_archive[
      handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["kept"]
    ]
      = handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["rows"][
        (handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["kept"] + 1)
      ]
    /\ handoff_handoffProtocol_entered(handoff_handoffProtocol_t_899)
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["kept"]
      = Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_intent
      = handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["rows"][
        (handoff_handoffProtocol_db[handoff_handoffProtocol_d_899]["kept"] + 1)
      ]
    /\ handoff_handoffProtocol_evidence(handoff_handoffProtocol_d_899)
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
      handoff_handoffProtocol_quintTupledLambdaParam2499_2516[4]
    IN
    LET (*
      @type: (() => Int);
    *)
    handoff_handoffProtocol_s ==
      handoff_handoffProtocol_quintTupledLambdaParam2499_2516[3]
    IN
    LET (*
      @type: (() => Str);
    *)
    handoff_handoffProtocol_d ==
      handoff_handoffProtocol_quintTupledLambdaParam2499_2516[2]
    IN
    LET (*
      @type: (() => Str);
    *)
    handoff_handoffProtocol_t ==
      handoff_handoffProtocol_quintTupledLambdaParam2499_2516[1]
    IN
    [token |-> handoff_handoffProtocol_t,
      home |-> handoff_handoffProtocol_d,
      slot |-> handoff_handoffProtocol_s,
      row |-> handoff_handoffProtocol_r]):
      handoff_handoffProtocol_quintTupledLambdaParam2499_2516 \in
        handoff_handoffProtocol_BINDINGS
          \X handoff_handoffProtocol_DBS
          \X handoff_handoffProtocol_SLOTS
          \X handoff_handoffProtocol_ROWS
  }

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_mayHalt(handoff_handoffProtocol_d_1375, handoff_handoffProtocol_s_1375) ==
  handoff_handoffProtocol_s_1375 \in handoff_handoffProtocol_BINDINGS
    /\ handoff_handoffProtocol_s_1375 /= handoff_handoffProtocol_owner
    /\ ~(handoff_handoffProtocol_s_1375 \in handoff_handoffProtocol_spent)
    /\ ~handoff_handoffProtocol_stopped
    /\ handoff_handoffProtocol_haltAccepts(handoff_handoffProtocol_d_1375)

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
        \/ (\E handoff_handoffProtocol_x_1675 \in handoff_handoffProtocol_released:
          ~(handoff_handoffProtocol_x_1675[1]
              < Len(handoff_handoffProtocol_records)
            /\ handoff_handoffProtocol_records[
              (handoff_handoffProtocol_x_1675[1] + 1)
            ]
              = handoff_handoffProtocol_x_1675[2])))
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried

(*
  @type: (({ gen: Int, heir: Str, prefix: Seq(Str) }, Str) => Bool);
*)
handoff_handoffProtocol_stage(handoff_handoffProtocol_c_1862, handoff_handoffProtocol_d_1862) ==
  handoff_handoffProtocol_claimable(handoff_handoffProtocol_c_1862)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1862]["made"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1862] =
            handoff_handoffProtocol_candidate(handoff_handoffProtocol_c_1862, handoff_handoffProtocol_d_1862)
      ]
    /\ handoff_handoffProtocol_gen' := handoff_handoffProtocol_gen + 1
    /\ handoff_handoffProtocol_owner' := handoff_handoffProtocol_c_1862["heir"]
    /\ handoff_handoffProtocol_stopped' := FALSE
    /\ handoff_handoffProtocol_heir' := ""
    /\ handoff_handoffProtocol_spent'
      := handoff_handoffProtocol_spent
        \union {handoff_handoffProtocol_c_1862["heir"]}
    /\ handoff_handoffProtocol_winner' := handoff_handoffProtocol_d_1862
    /\ handoff_handoffProtocol_basis'
      := handoff_handoffProtocol_c_1862["prefix"]
    /\ handoff_handoffProtocol_records' := handoff_handoffProtocol_records
    /\ handoff_handoffProtocol_intent' := handoff_handoffProtocol_intent
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str) => Bool);
*)
handoff_handoffProtocol_finish(handoff_handoffProtocol_d_2008) ==
  handoff_handoffProtocol_mayFinish(handoff_handoffProtocol_d_2008)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_2008] =
            [
              [
                handoff_handoffProtocol_db[handoff_handoffProtocol_d_2008] EXCEPT
                  !["retired"] = FALSE
              ] EXCEPT
                !["latched"] =
                  handoff_handoffProtocol_db[handoff_handoffProtocol_d_2008][
                      "latched"
                    ]
                    \/ handoff_handoffProtocol_carried
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_serving(handoff_handoffProtocol_t_240, handoff_handoffProtocol_d_240) ==
  (handoff_handoffProtocol_entered(handoff_handoffProtocol_t_240)
      /\ handoff_handoffProtocol_bound(handoff_handoffProtocol_t_240, handoff_handoffProtocol_d_240))
    /\ handoff_handoffProtocol_agrees(handoff_handoffProtocol_d_240)

(*
  @type: (({ home: Str, row: Str, slot: Int, token: Str }) => Bool);
*)
handoff_handoffProtocol_offer(handoff_handoffProtocol_k_663) ==
  handoff_handoffProtocol_mayOffer(handoff_handoffProtocol_k_663)
    /\ handoff_handoffProtocol_intent'
      := (IF handoff_handoffProtocol_intent = ""
      THEN handoff_handoffProtocol_k_663["row"]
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (({ home: Str, row: Str, slot: Int, token: Str }) => Bool);
*)
handoff_handoffProtocol_retain(handoff_handoffProtocol_k_816) ==
  handoff_handoffProtocol_mayRetain(handoff_handoffProtocol_k_816)
    /\ handoff_handoffProtocol_records'
      := Append(handoff_handoffProtocol_records, handoff_handoffProtocol_k_816[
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_confirm(handoff_handoffProtocol_t_1091, handoff_handoffProtocol_d_1091) ==
  handoff_handoffProtocol_mayConfirm(handoff_handoffProtocol_t_1091, handoff_handoffProtocol_d_1091)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1091] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_1091] EXCEPT
                !["kept"] =
                  handoff_handoffProtocol_db[handoff_handoffProtocol_d_1091][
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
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
handoff_handoffProtocol_clone(handoff_handoffProtocol_d_2050, handoff_handoffProtocol_copy_2050) ==
  handoff_handoffProtocol_db[handoff_handoffProtocol_d_2050]["made"]
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_copy_2050]["made"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_copy_2050] =
            handoff_handoffProtocol_db[handoff_handoffProtocol_d_2050]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_retainFound(handoff_handoffProtocol_t_956, handoff_handoffProtocol_d_956) ==
  handoff_handoffProtocol_mayRetainFound(handoff_handoffProtocol_t_956, handoff_handoffProtocol_d_956)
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Int, Int) => Bool);
*)
handoff_handoffProtocol_primaryRollback(handoff_handoffProtocol_d_2151, handoff_handoffProtocol_rows_2151,
handoff_handoffProtocol_kept_2151) ==
  handoff_handoffProtocol_db[handoff_handoffProtocol_d_2151]["made"]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2151]["born"]
      <= handoff_handoffProtocol_kept_2151
    /\ handoff_handoffProtocol_kept_2151 <= handoff_handoffProtocol_rows_2151
    /\ handoff_handoffProtocol_rows_2151
      <= Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_2151]["rows"])
    /\ handoff_handoffProtocol_kept_2151
      <= handoff_handoffProtocol_db[handoff_handoffProtocol_d_2151]["kept"]
    /\ (handoff_handoffProtocol_rows_2151
        < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_2151]["rows"])
      \/ handoff_handoffProtocol_kept_2151
        < handoff_handoffProtocol_db[handoff_handoffProtocol_d_2151]["kept"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_2151] =
            [
              [
                [
                  [
                    [
                      handoff_handoffProtocol_db[handoff_handoffProtocol_d_2151]
                        EXCEPT
                        !["rows"] =
                          SubSeq(handoff_handoffProtocol_db[
                            handoff_handoffProtocol_d_2151
                          ][
                            "rows"
                          ], (0 + 1), handoff_handoffProtocol_rows_2151)
                    ] EXCEPT
                      !["kept"] = handoff_handoffProtocol_kept_2151
                  ] EXCEPT
                    !["retired"] = FALSE
                ] EXCEPT
                  !["frozen"] = FALSE
              ] EXCEPT
                !["latched"] = FALSE
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (({ gen: Int, heir: Str, prefix: Seq(Str) }, Str) => Bool);
*)
handoff_handoffProtocol_stageOnly(handoff_handoffProtocol_c_1906, handoff_handoffProtocol_d_1906) ==
  handoff_handoffProtocol_c_1906 \in handoff_handoffProtocol_certs
    /\ handoff_handoffProtocol_archived(handoff_handoffProtocol_c_1906["prefix"])
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1906]["made"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1906] =
            handoff_handoffProtocol_candidate(handoff_handoffProtocol_c_1906, handoff_handoffProtocol_d_1906)
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Int) => Bool);
*)
handoff_handoffProtocol_authorityRollback(handoff_handoffProtocol_keep_2211) ==
  handoff_handoffProtocol_keep_2211 >= 0
    /\ handoff_handoffProtocol_keep_2211 < Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_records'
      := SubSeq(handoff_handoffProtocol_records, (0 + 1), handoff_handoffProtocol_keep_2211)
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Int) => Bool);
*)
handoff_handoffProtocol_archiveLoss(handoff_handoffProtocol_slot_2472) ==
  handoff_handoffProtocol_slot_2472 \in DOMAIN handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_archive'
      := [
        handoff_handoffProtocol_k_2452 \in
          DOMAIN handoff_handoffProtocol_archive
            \ {handoff_handoffProtocol_slot_2472} |->
          handoff_handoffProtocol_archive[handoff_handoffProtocol_k_2452]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Int) => Bool);
*)
handoff_handoffProtocol_restoreBoth(handoff_handoffProtocol_d_2323, handoff_handoffProtocol_keep_2323) ==
  handoff_handoffProtocol_d_2323 = handoff_handoffProtocol_winner
    /\ handoff_handoffProtocol_keep_2323
      >= handoff_handoffProtocol_db[handoff_handoffProtocol_d_2323]["born"]
    /\ handoff_handoffProtocol_keep_2323 < Len(handoff_handoffProtocol_records)
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2323]["made"]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_2323]["writer"]
      = handoff_handoffProtocol_owner
    /\ handoff_handoffProtocol_records'
      := SubSeq(handoff_handoffProtocol_records, (0 + 1), handoff_handoffProtocol_keep_2323)
    /\ handoff_handoffProtocol_intent' := ""
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_2323] =
            [
              [
                handoff_handoffProtocol_db[handoff_handoffProtocol_d_2323] EXCEPT
                  !["rows"] =
                    SubSeq(handoff_handoffProtocol_db[
                      handoff_handoffProtocol_d_2323
                    ][
                      "rows"
                    ], (0 + 1), handoff_handoffProtocol_keep_2323)
              ] EXCEPT
                !["kept"] =
                  IF handoff_handoffProtocol_db[handoff_handoffProtocol_d_2323][
                    "kept"
                  ]
                    < handoff_handoffProtocol_keep_2323
                  THEN handoff_handoffProtocol_db[
                    handoff_handoffProtocol_d_2323
                  ][
                    "kept"
                  ]
                  ELSE handoff_handoffProtocol_keep_2323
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried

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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_halt(handoff_handoffProtocol_d_1458, handoff_handoffProtocol_s_1458) ==
  handoff_handoffProtocol_mayHalt(handoff_handoffProtocol_d_1458, handoff_handoffProtocol_s_1458)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1458] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_1458] EXCEPT
                !["retired"] = TRUE
            ]
      ]
    /\ handoff_handoffProtocol_stopped' := TRUE
    /\ handoff_handoffProtocol_heir' := handoff_handoffProtocol_s_1458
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
    /\ handoff_handoffProtocol_carried'
      := (handoff_handoffProtocol_carried
        \/ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1458]["latched"])
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str, Str) => Bool);
*)
handoff_handoffProtocol_mayReserve(handoff_handoffProtocol_t_437, handoff_handoffProtocol_d_437,
handoff_handoffProtocol_r_437) ==
  handoff_handoffProtocol_serving(handoff_handoffProtocol_t_437, handoff_handoffProtocol_d_437)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_437]["frozen"])
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_437]["latched"])
    /\ ~(handoff_handoffProtocol_holds(handoff_handoffProtocol_db[
      handoff_handoffProtocol_d_437
    ][
      "rows"
    ], handoff_handoffProtocol_r_437))

(*
  @type: (() => Set(<<Str, Str>>));
*)
handoff_handoffProtocol_servers ==
  {
    handoff_handoffProtocol_w_2737 \in handoff_handoffProtocol_WRITERS:
      handoff_handoffProtocol_serving(handoff_handoffProtocol_w_2737[1], handoff_handoffProtocol_w_2737[
        2
      ])
  }

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_mayClear(handoff_handoffProtocol_t_530, handoff_handoffProtocol_d_530) ==
  handoff_handoffProtocol_serving(handoff_handoffProtocol_t_530, handoff_handoffProtocol_d_530)
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_530]["frozen"])
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_530]["kept"]
      < Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_530]["rows"])
    /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_d_530]["kept"]
      \in DOMAIN handoff_handoffProtocol_archive)

(*
  @type: ((Str, Str, Int) => Bool);
*)
handoff_handoffProtocol_mayRelease(handoff_handoffProtocol_t_1115, handoff_handoffProtocol_d_1115,
handoff_handoffProtocol_slot_1115) ==
  (handoff_handoffProtocol_serving(handoff_handoffProtocol_t_1115, handoff_handoffProtocol_d_1115)
      /\ handoff_handoffProtocol_slot_1115 >= 0)
    /\ handoff_handoffProtocol_slot_1115
      < handoff_handoffProtocol_db[handoff_handoffProtocol_d_1115]["kept"]

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_haltInterrupted(handoff_handoffProtocol_d_1495, handoff_handoffProtocol_s_1495) ==
  handoff_handoffProtocol_mayHalt(handoff_handoffProtocol_d_1495, handoff_handoffProtocol_s_1495)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1495] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_1495] EXCEPT
                !["retired"] = TRUE
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_deadline ==
  ~handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_serving(handoff_handoffProtocol_owner, handoff_handoffProtocol_winner)
    /\ handoff_handoffProtocol_ended' := TRUE
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_winner] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_winner] EXCEPT
                !["latched"] = TRUE
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_freeze(handoff_handoffProtocol_t_1218, handoff_handoffProtocol_d_1218) ==
  handoff_handoffProtocol_serving(handoff_handoffProtocol_t_1218, handoff_handoffProtocol_d_1218)
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1218]["latched"]
    /\ handoff_handoffProtocol_db[handoff_handoffProtocol_d_1218]["kept"]
      = Len(handoff_handoffProtocol_db[handoff_handoffProtocol_d_1218]["rows"])
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_1218] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_1218] EXCEPT
                !["frozen"] = TRUE
            ]
      ]
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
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
handoff_handoffProtocol_reserve(handoff_handoffProtocol_t_492, handoff_handoffProtocol_d_492,
handoff_handoffProtocol_r_492) ==
  handoff_handoffProtocol_mayReserve(handoff_handoffProtocol_t_492, handoff_handoffProtocol_d_492,
    handoff_handoffProtocol_r_492)
    /\ handoff_handoffProtocol_db'
      := [
        handoff_handoffProtocol_db EXCEPT
          ![handoff_handoffProtocol_d_492] =
            [
              handoff_handoffProtocol_db[handoff_handoffProtocol_d_492] EXCEPT
                !["rows"] =
                  Append(handoff_handoffProtocol_db[
                    handoff_handoffProtocol_d_492
                  ][
                    "rows"
                  ], handoff_handoffProtocol_r_492)
            ]
      ]
    /\ handoff_handoffProtocol_reserved'
      := handoff_handoffProtocol_reserved \union {handoff_handoffProtocol_r_492}
    /\ handoff_handoffProtocol_released' := handoff_handoffProtocol_released
    /\ handoff_handoffProtocol_ghostsKept
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_cleared' := handoff_handoffProtocol_cleared
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried

(*
  @type: ((Str, Str) => Bool);
*)
handoff_handoffProtocol_clear(handoff_handoffProtocol_t_584, handoff_handoffProtocol_d_584) ==
  handoff_handoffProtocol_mayClear(handoff_handoffProtocol_t_584, handoff_handoffProtocol_d_584)
    /\ handoff_handoffProtocol_cleared'
      := handoff_handoffProtocol_cleared
        \union {[token |-> handoff_handoffProtocol_t_584,
          home |-> handoff_handoffProtocol_d_584,
          slot |->
            handoff_handoffProtocol_db[handoff_handoffProtocol_d_584]["kept"],
          row |->
            handoff_handoffProtocol_db[handoff_handoffProtocol_d_584]["rows"][
              (handoff_handoffProtocol_db[handoff_handoffProtocol_d_584]["kept"]
                + 1)
            ]]}
    /\ handoff_handoffProtocol_authorityKept
    /\ handoff_handoffProtocol_archive' := handoff_handoffProtocol_archive
    /\ handoff_handoffProtocol_db' := handoff_handoffProtocol_db
    /\ handoff_handoffProtocol_witnessesKept
    /\ handoff_handoffProtocol_ended' := handoff_handoffProtocol_ended
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried
    /\ handoff_handoffProtocol_historyKept

(*
  @type: ((Str, Str, Int) => Bool);
*)
handoff_handoffProtocol_release(handoff_handoffProtocol_t_1164, handoff_handoffProtocol_d_1164,
handoff_handoffProtocol_slot_1164) ==
  handoff_handoffProtocol_mayRelease(handoff_handoffProtocol_t_1164, handoff_handoffProtocol_d_1164,
    handoff_handoffProtocol_slot_1164)
    /\ handoff_handoffProtocol_released'
      := handoff_handoffProtocol_released
        \union {<<
          handoff_handoffProtocol_slot_1164, handoff_handoffProtocol_db[
            handoff_handoffProtocol_d_1164
          ][
            "rows"
          ][
            (handoff_handoffProtocol_slot_1164 + 1)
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
    /\ handoff_handoffProtocol_carried' := handoff_handoffProtocol_carried

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_servingKeepsReleased ==
  \A handoff_handoffProtocol_w_3068 \in handoff_handoffProtocol_servers:
    \A handoff_handoffProtocol_x_3066 \in handoff_handoffProtocol_released:
      handoff_handoffProtocol_x_3066[1]
          < handoff_handoffProtocol_db[handoff_handoffProtocol_w_3068[2]][
            "kept"
          ]
        /\ handoff_handoffProtocol_db[handoff_handoffProtocol_w_3068[2]]["rows"][
          (handoff_handoffProtocol_x_3066[1] + 1)
        ]
          = handoff_handoffProtocol_x_3066[2]

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_cutoffSurvivesHandoff ==
  handoff_handoffProtocol_ended
    => (\A handoff_handoffProtocol_w_2764 \in handoff_handoffProtocol_servers:
      handoff_handoffProtocol_db[handoff_handoffProtocol_w_2764[2]]["latched"]
        /\ (\A handoff_handoffProtocol_r_2761 \in handoff_handoffProtocol_ROWS:
          ~(handoff_handoffProtocol_mayReserve(handoff_handoffProtocol_w_2764[1],
          handoff_handoffProtocol_w_2764[2], handoff_handoffProtocol_r_2761))))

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
    /\ (\A handoff_handoffProtocol_w_2792 \in handoff_handoffProtocol_servers:
      (handoff_handoffProtocol_w_2792[1] = handoff_handoffProtocol_owner
          /\ handoff_handoffProtocol_w_2792[2] = handoff_handoffProtocol_winner)
        /\ handoff_handoffProtocol_evidence(handoff_handoffProtocol_w_2792[2])
          = handoff_handoffProtocol_records)

(*
  @type: (() => Bool);
*)
handoff_handoffProtocol_fencedWriterIsIdle ==
  (\A handoff_handoffProtocol_w_2873 \in handoff_handoffProtocol_WRITERS:
      LET (*
        @type: (() => Bool);
      *)
      handoff_handoffProtocol_live ==
        (handoff_handoffProtocol_w_2873[1] = handoff_handoffProtocol_owner
            /\ ~handoff_handoffProtocol_stopped)
          /\ ~(handoff_handoffProtocol_db[handoff_handoffProtocol_w_2873[2]][
            "retired"
          ])
      IN
      (handoff_handoffProtocol_mayClear(handoff_handoffProtocol_w_2873[1], handoff_handoffProtocol_w_2873[
          2
        ])
          => handoff_handoffProtocol_live)
        /\ (handoff_handoffProtocol_mayRetainFound(handoff_handoffProtocol_w_2873[
          1
        ], handoff_handoffProtocol_w_2873[2])
          => handoff_handoffProtocol_live)
        /\ (handoff_handoffProtocol_mayConfirm(handoff_handoffProtocol_w_2873[1],
        handoff_handoffProtocol_w_2873[2])
          => handoff_handoffProtocol_live)
        /\ (\A handoff_handoffProtocol_r_2855 \in handoff_handoffProtocol_ROWS:
          handoff_handoffProtocol_mayReserve(handoff_handoffProtocol_w_2873[1], handoff_handoffProtocol_w_2873[
            2
          ], handoff_handoffProtocol_r_2855)
            => handoff_handoffProtocol_live)
        /\ (\A handoff_handoffProtocol_slot_2869 \in handoff_handoffProtocol_SLOTS:
          handoff_handoffProtocol_mayRelease(handoff_handoffProtocol_w_2873[1], handoff_handoffProtocol_w_2873[
            2
          ], handoff_handoffProtocol_slot_2869)
            => handoff_handoffProtocol_live))
    /\ (\A handoff_handoffProtocol_k_2909 \in handoff_handoffProtocol_TASKS:
      (handoff_handoffProtocol_mayOffer(handoff_handoffProtocol_k_2909)
          => handoff_handoffProtocol_k_2909["token"]
              = handoff_handoffProtocol_owner
            /\ ~handoff_handoffProtocol_stopped)
        /\ (handoff_handoffProtocol_mayRetain(handoff_handoffProtocol_k_2909)
          => (handoff_handoffProtocol_k_2909["token"]
                = handoff_handoffProtocol_owner
              /\ ~handoff_handoffProtocol_stopped)
            /\ ~(handoff_handoffProtocol_db[
              handoff_handoffProtocol_k_2909["home"]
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
  (((((((((((((((handoff_handoffProtocol_cutoffSurvivesHandoff
                                  /\ handoff_handoffProtocol_oneReleasingWriter)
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
