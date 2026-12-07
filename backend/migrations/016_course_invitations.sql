BEGIN;

-- Course permissions are separate from practice roles in training workspaces.
ALTER TABLE login_accounts ADD COLUMN is_course_admin BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE login_accounts ADD COLUMN access_expires_at TIMESTAMPTZ;
ALTER TABLE login_accounts ADD COLUMN access_disabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE course_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    access_days INTEGER NOT NULL CHECK (access_days BETWEEN 1 AND 3650),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '7 days',
    created_by UUID REFERENCES login_accounts(user_id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,
    accepted_at TIMESTAMPTZ,
    accepted_by UUID UNIQUE REFERENCES login_accounts(user_id) ON DELETE RESTRICT,
    CHECK ((accepted_at IS NULL) = (accepted_by IS NULL))
);
CREATE UNIQUE INDEX course_invitations_pending_email ON course_invitations (LOWER(email))
    WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX course_invitations_created_at ON course_invitations (created_at DESC);

-- The provisioning connection serves authenticated course administrators.
-- Practice handlers must never read tokens or change access controls.
ALTER TABLE course_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON course_invitations FROM PUBLIC, ehr_workspace_app;

COMMIT;
