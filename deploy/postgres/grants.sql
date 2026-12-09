-- Use separate, non-owner login roles created by your secret provisioning system.
BEGIN;
GRANT USAGE ON SCHEMA sv_box TO sv_in,sv_archive,sv_close;
GRANT EXECUTE ON FUNCTION sv_box.reserve(text,text,text),sv_box.latest(text,text),sv_box.bound_poll(text),
  sv_box.consume_status(text,bytea,bigint) TO sv_in;
GRANT EXECUTE ON FUNCTION sv_box.next_packet(text),sv_box.confirm(text,bigint,text,text,bytea) TO sv_archive;
GRANT EXECUTE ON FUNCTION sv_box.freeze(text),sv_box.frozen_page(text,bigint) TO sv_close;
COMMIT;
