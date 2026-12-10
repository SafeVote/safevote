-- Test-mode Format 2 only. Install as a dedicated owner. Use a distinct,
-- non-owner login for each tenant, never SET ROLE on a shared login. Give
-- application roles only the rights in grantFormat2. Lean checks evidence
-- outside transactions. These functions constrain storage transitions only.
BEGIN;
CREATE SCHEMA sv_format2;
REVOKE ALL ON SCHEMA sv_format2 FROM PUBLIC;

CREATE TABLE sv_format2.election (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL CHECK (definition ~ '^[0-9a-f]{64}$'),
  code text COLLATE "C" NOT NULL CHECK (code ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (tenant,definition,code)
);

CREATE TABLE sv_format2.history (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL,
  code text COLLATE "C" NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 1 AND 256),
  root text COLLATE "C" NOT NULL CHECK (root ~ '^[0-9a-f]{64}$'),
  history bytea NOT NULL CHECK (octet_length(history) BETWEEN 1 AND 16777216),
  PRIMARY KEY (tenant,definition,code,size),
  FOREIGN KEY (tenant,definition,code) REFERENCES sv_format2.election
);

CREATE TABLE sv_format2.slots (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL,
  code text COLLATE "C" NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 255),
  payload bytea NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND 16777216),
  credential bytea NOT NULL CHECK (octet_length(credential) <= 1048576),
  note bytea CHECK (octet_length(note) BETWEEN 1 AND 1048576),
  CHECK (octet_length(credential) = 0 OR octet_length(payload) <= 1048576),
  PRIMARY KEY (tenant,definition,code,position),
  FOREIGN KEY (tenant,definition,code,position) REFERENCES sv_format2.history
);
-- A hash locates a candidate. Only equality of both complete byte strings
-- permits a retry. A collision fails closed at insertion, never overwrites.
CREATE UNIQUE INDEX slot_identity ON sv_format2.slots
  (tenant,definition,code,sha256(payload),sha256(credential));
CREATE UNIQUE INDEX one_pending ON sv_format2.slots
  (tenant,definition,code) WHERE note IS NULL;

CREATE TABLE sv_format2.frozen (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL,
  code text COLLATE "C" NOT NULL,
  size integer NOT NULL,
  root text COLLATE "C" NOT NULL CHECK (root ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (tenant,definition,code),
  FOREIGN KEY (tenant,definition,code,size) REFERENCES sv_format2.history
);

CREATE TABLE sv_format2.journal (
  tenant name NOT NULL DEFAULT session_user,
  definition text COLLATE "C" NOT NULL,
  code text COLLATE "C" NOT NULL,
  stage text COLLATE "C" NOT NULL CHECK (stage ~ '^[a-z-]{1,32}$'),
  request bytea NOT NULL CHECK (octet_length(request) BETWEEN 1 AND 16778240),
  response bytea NOT NULL CHECK (octet_length(response) BETWEEN 1 AND 16777216),
  PRIMARY KEY (tenant,definition,code,stage),
  FOREIGN KEY (tenant,definition,code) REFERENCES sv_format2.frozen
);

-- The read policy and the write functions bind to the authenticated login,
-- not a caller argument, GUC or inherited role. No table writes are granted.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['election','history','slots','frozen','journal'] LOOP
    EXECUTE format('ALTER TABLE sv_format2.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_rows ON sv_format2.%I FOR SELECT USING (tenant=session_user)', t);
  END LOOP;
END
$$;

CREATE FUNCTION sv_format2.provision(d text, c text, n integer, r text, h bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  -- A transferred election keeps its original key permanently reserved.
  INSERT INTO sv_format2.election(definition,code) VALUES(d,c) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'election-exists'; END IF;
  INSERT INTO sv_format2.history(definition,code,size,root,history) VALUES(d,c,n,r,h);
END
$$;

-- Hold exactly one election row until the transaction ends. The caller
-- uses READ COMMITTED so subsequent reads see the previous lock holder.
CREATE FUNCTION sv_format2.lock_election(d text, c text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
    THEN RAISE EXCEPTION 'invalid-isolation'; END IF;
  PERFORM FROM sv_format2.election
    WHERE tenant=session_user AND definition=d AND code=c FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wrong-election'; END IF;
  -- A transfer moves every history but leaves the source election row.
  -- Use a fresh statement after waiting for the lock so a former writer
  -- cannot complete a reservation that now belongs to its successor.
  IF NOT EXISTS (SELECT FROM sv_format2.history
    WHERE tenant=session_user AND definition=d AND code=c)
    THEN RAISE EXCEPTION 'writer-retired'; END IF;
END
$$;

-- Check the fence again for direct calls to the granted write functions.
CREATE FUNCTION sv_format2.writable(d text, c text, n integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM sv_format2.lock_election(d,c);
  IF EXISTS (SELECT FROM sv_format2.frozen WHERE tenant=session_user AND definition=d AND code=c)
    THEN RAISE EXCEPTION 'recording-frozen'; END IF;
  IF n IS DISTINCT FROM (SELECT max(size) FROM sv_format2.history
    WHERE tenant=session_user AND definition=d AND code=c)
    THEN RAISE EXCEPTION 'stale-head'; END IF;
END
$$;

CREATE FUNCTION sv_format2.reserve(d text, c text, n integer, p bytea, cred bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM sv_format2.writable(d,c,n);
  INSERT INTO sv_format2.slots(definition,code,position,payload,credential) VALUES(d,c,n,p,cred);
END
$$;

CREATE FUNCTION sv_format2.complete(d text, c text, n integer, p bytea, cred bytea,
                                    signed_note bytea, r text, h bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM sv_format2.writable(d,c,n);
  UPDATE sv_format2.slots SET note=signed_note
    WHERE tenant=session_user AND definition=d AND code=c AND position=n
      AND payload=p AND credential=cred AND note IS NULL AND signed_note IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'damaged-history'; END IF;
  INSERT INTO sv_format2.history(definition,code,size,root,history) VALUES(d,c,n+1,r,h);
END
$$;

CREATE FUNCTION sv_format2.freeze(d text, c text, n integer, r text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM sv_format2.writable(d,c,n);
  IF EXISTS (SELECT FROM sv_format2.slots
    WHERE tenant=session_user AND definition=d AND code=c AND note IS NULL)
    THEN RAISE EXCEPTION 'recording-pending'; END IF;
  INSERT INTO sv_format2.frozen(definition,code,size,root)
    SELECT definition,code,size,root FROM sv_format2.history
    WHERE tenant=session_user AND definition=d AND code=c AND size=n AND root=r;
  IF NOT FOUND THEN RAISE EXCEPTION 'stale-head'; END IF;
END
$$;

CREATE FUNCTION sv_format2.save(d text, c text, st text, req bytea, reply bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM sv_format2.lock_election(d,c);
  INSERT INTO sv_format2.journal(definition,code,stage,request,response) VALUES(d,c,st,req,reply);
END
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA sv_format2 FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA sv_format2 FROM PUBLIC;
COMMIT;
