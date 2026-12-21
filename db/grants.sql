-- Read-only access for the Vercel API (DATABASE_URL_READONLY). Run after every migration by
-- scripts/db-migrate.mjs; safe to re-run. Does nothing until a role named schelagg_reader
-- exists. Create it once in the Neon SQL editor as the owner (SQL, not the Neon console's
-- Roles page, which makes every role a member of neon_superuser):
--
--   create role schelagg_reader with login password '<generate one>';
--
-- then put its connection string in Vercel's DATABASE_URL_READONLY. Never commit it.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'schelagg_reader') then
    grant usage on schema public to schelagg_reader;
    grant select on sources, sessions, occurrences, session_changes, scrape_runs to schelagg_reader;
    -- Tables a later migration adds are readable too (when created by this same owner).
    alter default privileges in schema public grant select on tables to schelagg_reader;
    -- The site's /api/hit records usage with this same login: insert only, into one table.
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'usage_events') then
      grant insert on usage_events to schelagg_reader;
      grant usage on sequence usage_events_id_seq to schelagg_reader;
    end if;
    -- The gate (lib/gate.js): /v1 counts every call with this login. It may add to the counters,
    -- blocks and usage, and read keys (hashes only); nothing else.
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'gate_counters') then
      grant select, insert, update on gate_counters, gate_blocks, api_usage_daily to schelagg_reader;
      grant select on api_keys to schelagg_reader;
    end if;
    -- /api/push (#376): a phone registers its push token, switches and saved events, or deletes them.
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'push_devices') then
      grant select, insert, update, delete on push_devices, push_saves to schelagg_reader;
    end if;
    -- Picked for you (#416): the traits a phone's saves add up to, sent with the same call.
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'push_picks') then
      grant select, insert, update, delete on push_picks to schelagg_reader;
    end if;
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'gate_awake') then
      grant select, insert on gate_awake to schelagg_reader;
    end if;
    -- The jobs' own files (lib/job-files.js) are for the jobs only, whole cities at once: not the API's
    -- to read (the default above would let it).
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'job_files') then
      revoke all on job_files from schelagg_reader;
    end if;
  end if;
end
$$;
