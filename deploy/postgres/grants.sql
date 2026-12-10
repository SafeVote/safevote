-- Use separate, non-owner login roles created by your secret provisioning system.
BEGIN;
GRANT USAGE ON SCHEMA sv_box TO sv_in,sv_archive,sv_close;
GRANT EXECUTE ON FUNCTION sv_box.preflight(text,text,text,text),sv_box.reserve(text,text,text,text),sv_box.latest(text,text,text),sv_box.bound_poll(text),sv_box.voting_time(text,text),
  sv_box.consume_status(text,bytea,bigint,text) TO sv_in;
GRANT EXECUTE ON FUNCTION sv_box.next_packet(text,text),sv_box.confirm(text,bigint,text,text,bytea,text) TO sv_archive;
GRANT EXECUTE ON FUNCTION sv_box.freeze(text,text),sv_box.frozen_page(text,bigint) TO sv_close;
GRANT EXECUTE ON FUNCTION sv_box.prefix(text,text) TO sv_in,sv_archive,sv_close;
COMMIT;
