BEGIN;
GRANT USAGE ON SCHEMA sv_guard TO sv_gate_in,sv_gate_archive,sv_gate_observer;
GRANT EXECUTE ON FUNCTION sv_guard.enter(text,bytea) TO sv_gate_in,sv_gate_archive;
GRANT EXECUTE ON FUNCTION sv_guard.consume_status(text,bytea,bytea,bigint) TO sv_gate_in;
GRANT EXECUTE ON FUNCTION sv_guard.offer(text,bytea,bigint,bytea),
  sv_guard.retain(text,bytea,bigint,text,bytea) TO sv_gate_archive;
GRANT EXECUTE ON FUNCTION sv_guard.observation(text) TO sv_gate_observer;
GRANT SELECT ON sv_guard.record TO sv_gate_observer;
COMMIT;
