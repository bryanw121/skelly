-- The gate (lib/gate.js, Dec 4 2026): API keys, rate-limit counters, blocks and per-day API
-- usage. Every /v1 call runs one statement over these (GATE_SQL) through the read-only role,
-- which db/grants.sql allows to write the counters and nothing else. Keys are stored as a
-- sha256 hash only; the key itself is shown once when it is made (scripts/api-key.mjs).

create table if not exists api_keys (
  id          text primary key,                 -- 'key_' + random; shown in dashboards and usage
  hash        text not null unique,             -- sha256 of the key (hex)
  prefix      text not null,                    -- first characters, to recognize a key
  label       text not null,                    -- who it is for: 'vteam', an email
  plan        text not null default 'free' check (plan in ('free', 'partner')),
  per_minute  integer,                          -- overrides the plan when set
  per_month   integer,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);

create table if not exists gate_counters (
  subject     text not null,                    -- key:<hash prefix>, tok:<token tail>, net:<network id>, anon:<network id>, strike:<subject>
  win         text not null,                    -- m2026-12-05T01:23, h2026-12-05T01, mo2026-12
  n           integer not null default 0,
  expires_at  timestamptz not null,
  primary key (subject, win)
);
create index if not exists gate_counters_expires on gate_counters (expires_at);

create table if not exists gate_blocks (
  subject     text primary key,
  until       timestamptz not null,
  reason      text not null,
  strikes     integer not null default 1,
  at          timestamptz not null default now()
);

create table if not exists api_usage_daily (
  day         date not null,
  subject     text not null,                    -- key:<hash prefix>, or 'visitor' / 'anonymous' as a whole
  calls       integer not null default 0,
  primary key (day, subject)
);
