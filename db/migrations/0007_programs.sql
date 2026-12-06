-- Leagues and tournaments (lib/programs-job.js, public/data/programs.json), so /v1/programs can
-- answer partners (vteam imports them, #330) and the site once it stops reading Pages. One row
-- per program, the feed's row as published; a program that leaves the feed is deleted (past its
-- deadline or removed by the organizer). program_feeds keeps when each build ran, so a reader
-- can tell a stale copy (vteam skips one older than 18 hours).

create table if not exists programs (
  id          text primary key,
  sport       text not null,
  region      text,                    -- a city id, or null for statewide series (NAGVA, Asian Olympics)
  state       text,                    -- 'TX'
  data        jsonb not null,
  updated_at  timestamptz not null
);

create index if not exists programs_region_idx on programs (region);
create index if not exists programs_state_idx on programs (state) where region is null;

create table if not exists program_feeds (
  generated_at timestamptz primary key
);
