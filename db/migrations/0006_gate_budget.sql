-- The gate's daily budget (lib/gate.js BUDGET, Dec 5 2026). Skelly's database is on Neon's free
-- plan: 100 CU-hours of compute and 5 GB of transfer a month, and running out of either stops it
-- until the next month. Per-caller limits don't bound that (a patient script under its limits keeps
-- the database awake all day), so the gate also counts the whole site: calls and bytes per day in
-- api_usage_daily ('system:calls', 'system:bytes'), and here which 5-minute stretches of each UTC
-- day a /v1 call kept the database awake (Neon sleeps after 5 idle minutes). Free callers are
-- turned away for the rest of the day once any of the three is spent; scripts/gate-budget.mjs
-- emails at half.

create table if not exists gate_awake (
  day   date not null,
  slot  smallint not null check (slot between 0 and 287),   -- minute of the UTC day / 5
  primary key (day, slot)
);
