BEGIN;
-- Keep consumed invitations consumed after a login is removed, while retaining
-- their email and acceptance timestamp as enrollment history.
ALTER TABLE course_invitations DROP CONSTRAINT course_invitations_check;
ALTER TABLE course_invitations DROP CONSTRAINT course_invitations_accepted_by_fkey;
ALTER TABLE course_invitations ADD CONSTRAINT invitation_acceptance_check
    CHECK (accepted_by IS NULL OR accepted_at IS NOT NULL);
ALTER TABLE course_invitations ADD CONSTRAINT course_invitations_accepted_by_fkey
    FOREIGN KEY (accepted_by) REFERENCES login_accounts(user_id) ON DELETE SET NULL;
COMMIT;
