-- Run once, as the database/schema owner with CREATEROLE permission.
-- Existing records remain together in the original workspace. New signups
-- provision an empty workspace atomically; training employees are not logins.
BEGIN;

CREATE TABLE workspaces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    owner_user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO workspaces (id, name)
VALUES ('00000000-0000-4000-8000-000000000001', 'Original practice');

-- Public identifiers and role definitions are shared. Every business table,
-- including junction tables, history and stored document bytes, is scoped.
DO $$
DECLARE t RECORD;
BEGIN
    FOR t IN SELECT tablename FROM pg_tables
             WHERE schemaname = current_schema()
               AND tablename NOT IN ('roles', 'workspaces', 'schema_migrations')
    LOOP
        EXECUTE format('ALTER TABLE %I ADD COLUMN workspace_id UUID', t.tablename);
        EXECUTE format('UPDATE %I SET workspace_id = %L', t.tablename,
                       '00000000-0000-4000-8000-000000000001');
        EXECUTE format('ALTER TABLE %I ALTER COLUMN workspace_id SET NOT NULL', t.tablename);
        EXECUTE format('ALTER TABLE %I ALTER COLUMN workspace_id SET DEFAULT
                        NULLIF(current_setting(''ehr.workspace_id'', true), '''')::uuid', t.tablename);
        EXECUTE format('ALTER TABLE %I ADD FOREIGN KEY (workspace_id) REFERENCES workspaces(id)', t.tablename);
        EXECUTE format('CREATE INDEX ON %I (workspace_id)', t.tablename);
    END LOOP;
END $$;

-- These formerly had one boolean primary key for the entire installation.
ALTER TABLE practice_billing_settings DROP CONSTRAINT practice_billing_settings_pkey;
ALTER TABLE practice_billing_settings ADD PRIMARY KEY (workspace_id);
ALTER TABLE practice_billing_profile DROP CONSTRAINT practice_billing_profile_pkey;
ALTER TABLE practice_billing_profile ADD PRIMARY KEY (workspace_id);

-- Employees in different training practices can use the same fictional email,
-- username or service code. Real login identities stay globally unique below.
DROP INDEX users_email_unique;
DROP INDEX users_username_unique;
CREATE UNIQUE INDEX users_email_unique ON users (workspace_id, LOWER(email));
CREATE UNIQUE INDEX users_username_unique ON users (workspace_id, LOWER(username));
DROP INDEX patients_account_number_unique;
CREATE UNIQUE INDEX patients_account_number_unique ON patients (workspace_id, account_number)
    WHERE account_number IS NOT NULL;
ALTER TABLE patient_payments DROP CONSTRAINT patient_payments_idempotency_key_key;
ALTER TABLE patient_payments ADD UNIQUE (workspace_id, idempotency_key);
ALTER TABLE patient_payment_refunds DROP CONSTRAINT patient_payment_refunds_idempotency_key_key;
ALTER TABLE patient_payment_refunds ADD UNIQUE (workspace_id, idempotency_key);
ALTER TABLE insurance_payments DROP CONSTRAINT insurance_payments_idempotency_key_key;
ALTER TABLE insurance_payments ADD UNIQUE (workspace_id, idempotency_key);

-- Extend all existing business relationships with workspace identity. This
-- also protects references the handler does not explicitly look up (e.g. an
-- assigned clinician), and all existing composite financial foreign keys.
DO $$
DECLARE
    f RECORD;
    child_cols TEXT;
    parent_cols TEXT;
    delete_action TEXT;
    update_action TEXT;
BEGIN
    FOR f IN
        SELECT c.oid, c.conrelid, c.confrelid, c.conkey, c.confkey,
               c.confdeltype, c.confupdtype, child.relname AS child_name,
               parent.relname AS parent_name
        FROM pg_constraint c
        JOIN pg_class child ON child.oid = c.conrelid
        JOIN pg_class parent ON parent.oid = c.confrelid
        JOIN pg_namespace n ON n.oid = child.relnamespace
        WHERE c.contype = 'f' AND n.nspname = current_schema()
          AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attname = 'workspace_id')
          AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.confrelid AND a.attname = 'workspace_id')
        ORDER BY c.oid
    LOOP
        SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
        INTO child_cols FROM unnest(f.conkey) WITH ORDINALITY k(num, ord)
        JOIN pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = k.num;
        SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
        INTO parent_cols FROM unnest(f.confkey) WITH ORDINALITY k(num, ord)
        JOIN pg_attribute a ON a.attrelid = f.confrelid AND a.attnum = k.num;

        EXECUTE format('CREATE UNIQUE INDEX %I ON %I (workspace_id, %s)',
                       'workspace_ref_' || f.oid, f.parent_name, parent_cols);
        delete_action := CASE f.confdeltype
            WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT'
            WHEN 'n' THEN 'SET NULL (' || child_cols || ')'
            ELSE 'NO ACTION' END;
        update_action := CASE f.confupdtype
            WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT' ELSE 'NO ACTION' END;
        EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I
                        FOREIGN KEY (workspace_id, %s) REFERENCES %I (workspace_id, %s)
                        ON DELETE %s ON UPDATE %s',
                       f.child_name, 'workspace_fk_' || f.oid, child_cols,
                       f.parent_name, parent_cols, delete_action, update_action);
    END LOOP;
END $$;

CREATE UNIQUE INDEX users_workspace_id_unique ON users (workspace_id, id);
ALTER TABLE workspaces ADD CONSTRAINT workspace_owner_same_workspace
    FOREIGN KEY (id, owner_user_id) REFERENCES users (workspace_id, id)
    DEFERRABLE INITIALLY DEFERRED;

-- Only explicitly provisioned login identities authenticate. Creating a
-- fictional employee in the Users module does not create another login.
CREATE TABLE login_accounts (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL,
    email TEXT NOT NULL,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    is_active BOOLEAN NOT NULL,
    FOREIGN KEY (workspace_id, user_id) REFERENCES users (workspace_id, id)
);
CREATE UNIQUE INDEX login_accounts_email_unique ON login_accounts (LOWER(email));
CREATE UNIQUE INDEX login_accounts_username_unique ON login_accounts (LOWER(username));
INSERT INTO login_accounts SELECT id, workspace_id, email, username, password_hash, is_active FROM users;

-- Keep credential/profile edits and deactivation atomic. The application
-- data role cannot read credential hashes or create login identities.
DO $$
BEGIN
    EXECUTE format($function$
        CREATE FUNCTION sync_login_account() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = %I, pg_temp AS $body$
        BEGIN
            UPDATE login_accounts SET email = NEW.email, username = NEW.username,
                password_hash = NEW.password_hash, is_active = NEW.is_active
            WHERE user_id = NEW.id;
            RETURN NEW;
        END $body$
    $function$, current_schema());
END $$;
REVOKE ALL ON FUNCTION sync_login_account() FROM PUBLIC;
CREATE TRIGGER users_sync_login AFTER UPDATE OF email, username, password_hash, is_active ON users
    FOR EACH ROW EXECUTE FUNCTION sync_login_account();

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ehr_workspace_app') THEN
        CREATE ROLE ehr_workspace_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ehr_workspace_app'
               AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole OR rolcreatedb)) THEN
        RAISE EXCEPTION 'ehr_workspace_app must be a restricted NOLOGIN role';
    END IF;
    EXECUTE format('GRANT ehr_workspace_app TO %I', current_user);
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO ehr_workspace_app', current_schema());
END $$;

DO $$
DECLARE t RECORD;
BEGIN
    FOR t IN SELECT tablename FROM pg_tables
             WHERE schemaname = current_schema()
               AND tablename NOT IN ('roles', 'workspaces', 'login_accounts', 'schema_migrations')
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.tablename);
        EXECUTE format('CREATE POLICY workspace_isolation ON %I TO ehr_workspace_app
                        USING (workspace_id = NULLIF(current_setting(''ehr.workspace_id'', true), '''')::uuid)
                        WITH CHECK (workspace_id = NULLIF(current_setting(''ehr.workspace_id'', true), '''')::uuid)', t.tablename);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO ehr_workspace_app', t.tablename);
    END LOOP;
    FOR t IN SELECT viewname FROM pg_views WHERE schemaname = current_schema()
    LOOP
        EXECUTE format('ALTER VIEW %I SET (security_invoker = true)', t.viewname);
        EXECUTE format('GRANT SELECT ON %I TO ehr_workspace_app', t.viewname);
    END LOOP;
    EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %I TO ehr_workspace_app', current_schema());
END $$;

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_workspace ON workspaces FOR SELECT TO ehr_workspace_app
    USING (id = NULLIF(current_setting('ehr.workspace_id', true), '')::uuid);
GRANT SELECT ON workspaces, roles TO ehr_workspace_app;
REVOKE ALL ON login_accounts FROM PUBLIC, ehr_workspace_app;
REVOKE SELECT ON users FROM ehr_workspace_app;
DO $$
DECLARE cols TEXT;
BEGIN
    SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO cols
    FROM pg_attribute WHERE attrelid = 'users'::regclass AND attnum > 0
      AND NOT attisdropped AND attname <> 'password_hash';
    EXECUTE format('GRANT SELECT (%s) ON users TO ehr_workspace_app', cols);
END $$;

UPDATE workspaces SET owner_user_id = (
    SELECT id FROM users ORDER BY (LOWER(email) = 'admin@ehr.local') DESC, created_at, id LIMIT 1
) WHERE id = '00000000-0000-4000-8000-000000000001';

COMMIT;
