-- What a city has besides events, sessions and programs (#330, lib/city-parts.js): its venues, free
-- public courts, open hours, markets without hours, the sources that feed it and their status, and
-- its court calendars. The site read these from published files only; /v1/cities, /v1/places,
-- /v1/sources and /v1/courts answer from here. One row per city and part, replaced by each run of
-- the job that makes it; generated_at is that run's clock, so an older run never overwrites a newer.
create table if not exists city_parts (
  region        text not null,
  part          text not null,
  data          jsonb not null,
  generated_at  timestamptz not null,
  primary key (region, part)
);
