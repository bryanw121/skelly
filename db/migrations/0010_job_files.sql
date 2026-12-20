-- The refresh jobs' own files (#330, lib/job-files.js): what one run leaves for the next (venue
-- coordinates, opening hours, what each source gave) and the feeds built from it. They live on the
-- public data branch today; this is their private home, so that branch can go. One row per file,
-- gzipped; sha is git's name for the content, so a run can tell which files changed without reading
-- them; at is the data branch commit they came from, so an older copy never replaces a newer one.
create table if not exists job_files (
  path  text primary key,
  sha   text not null,
  body  bytea not null,
  at    timestamptz not null
);
alter table job_files alter column body set storage external; -- already gzipped
