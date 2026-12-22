-- Short-lived values: locks, counters and the public cache.
create table if not exists entries (
  key text collate "C" primary key,
  value text not null,
  expires_at timestamptz not null
);

-- Values that are also listed by name, in order. Without expiry, they stay.
create table if not exists records (
  space text not null,
  name text collate "C" not null,
  value text not null,
  expires_at timestamptz,
  primary key (space, name)
);
