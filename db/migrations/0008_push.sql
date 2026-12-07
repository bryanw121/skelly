-- Push notifications (#376): reminders before a saved event and an alert when one is moved or
-- cancelled. Skelly has no accounts, so a phone is its push token. A phone that turns
-- notifications on sends its token, its two switches and the events it saved (POST /api/push);
-- turning everything off deletes the device and, by cascade, what it saved and was sent.
-- Written by the API with the read-only login (db/grants.sql) and by the sender
-- (scripts/push-send.mjs, owner login).

create table push_devices (
  token           text primary key,                -- APNs device token (hex)
  platform        text not null default 'ios' check (platform in ('ios')),
  remind          boolean not null default true,   -- "Before it starts"
  remind_minutes  integer not null default 60 check (remind_minutes between 10 and 1440),
  changes         boolean not null default true,   -- "If it's moved or cancelled"
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table push_saves (
  token       text not null references push_devices (token) on delete cascade,
  key         text not null,                       -- web/saved.js key: 'ev:<id>' or 's:<id>:<date>'
  kind        text not null check (kind in ('event', 'session')),
  item_id     text not null,                       -- events.id or sessions.id
  region      text,
  title       text not null,
  venue       text,
  date        date not null,                       -- the day it was saved for
  start_time  text,                                -- 'HH:MM' local, as saved
  primary key (token, key)
);
create index push_saves_date_idx on push_saves (date);

-- What was sent, so the job (every 15 minutes) sends each thing once.
create table push_sent (
  token    text not null references push_devices (token) on delete cascade,
  key      text not null,
  what     text not null,                          -- 'reminder' | 'moved:<what it moved to>' | 'cancelled'
  sent_at  timestamptz not null default now(),
  primary key (token, key, what)
);
