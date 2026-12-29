-- Every open explorer polls the queue each fifteen seconds. Finished jobs are never deleted, so
-- without these each poll reads the whole, growing table several times over.
--
-- Not CONCURRENTLY, because migrate.sh runs every file in a transaction. Queueing and claiming
-- wait while the indexes build.

-- One batch's jobs.
create index if not exists "regeneration_job_batch" on "regeneration_job" ("batchId");

-- The last day's jobs.
create index if not exists "regeneration_job_queued" on "regeneration_job" ("queuedAt");
