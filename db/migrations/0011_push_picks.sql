-- Picked for you (#416): a phone that asked to hear about new events like the ones it saves. The
-- phone works out what those have in common and sends only that (lib/picks.js traits); the sender
-- (lib/picks-job.js) matches new events with it, at most 2 a week. Turning it off, "Forget my picks" and
-- forgetting the phone all delete the row. What was sent is in push_sent (what = 'pick:<title>').
create table push_picks (
  token    text primary key references push_devices (token) on delete cascade,
  traits   jsonb not null default '[]',            -- [{ id, label?, lat?, lng? }]
  regions  jsonb not null default '[]',            -- the cities it saves in
  quiet    boolean not null default true,          -- no alerts 9 PM to 8 AM
  since    timestamptz not null default now()      -- only events first seen after this are new to it
);
