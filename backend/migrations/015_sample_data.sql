BEGIN;

-- Completion belongs to the workspace so edited/deleted samples are never
-- recreated by a retry. No existing workspace is seeded by this migration.
ALTER TABLE workspaces ADD COLUMN sample_seed_version TEXT;
ALTER TABLE workspaces ADD COLUMN sample_seeded_at TIMESTAMPTZ;

ALTER TABLE patients ADD COLUMN is_sample BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE payers ADD COLUMN is_sample BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE insurance_policies ADD COLUMN is_sample BOOLEAN NOT NULL DEFAULT FALSE;

COMMIT;
