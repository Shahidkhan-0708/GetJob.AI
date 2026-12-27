-- One application record per user per job.
--
-- POST /jobs/:id/apply-direct used check-then-insert, so two concurrent
-- retries could both pass the check and insert duplicate applications.
-- This unique index makes the database the referee; the route now upserts
-- on (user_id, job_id) instead of checking first.
--
-- If duplicates already exist this index creation fails loudly rather than
-- deleting rows silently. Inspect them first:
--   SELECT user_id, job_id, count(*) FROM applications
--   GROUP BY user_id, job_id HAVING count(*) > 1;
-- then delete the later duplicates (keeping the earliest created_at) and
-- re-run this migration.

CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_user_job_unique
  ON applications (user_id, job_id);
