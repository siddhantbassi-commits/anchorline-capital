/**
 * Schema migrations, embedded as strings so they are always in the deployed bundle (no file tracing surprises).
 * Everything lives in the `anchor` schema so it can share one Supabase project with other work. Applied in order, once each.
 */
export interface Migration {
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    name: "20261215000100_core",
    sql: `
create schema if not exists anchor;

create table if not exists anchor.kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Versioned pilot conditions. The newest row whose effective_from has passed is in force.
create table if not exists anchor.conditions (
  id bigserial primary key,
  version int not null unique,
  effective_from timestamptz not null default now(),
  params jsonb not null,
  summary text not null,
  source text not null check (source in ('initial','email','operator')),
  email_id bigint,
  created_at timestamptz not null default now()
);

create table if not exists anchor.sources (
  id text primary key,
  name text not null,
  kind text not null,
  homepage text,
  prior_alpha numeric not null default 2,
  prior_beta numeric not null default 2,
  alpha numeric not null default 2,
  beta numeric not null default 2,
  enabled boolean not null default true,
  last_fetch_at timestamptz,
  last_fetch_ok boolean,
  last_error text,
  items_total int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists anchor.source_trust_log (
  id bigserial primary key,
  ts timestamptz not null default now(),
  source_id text not null references anchor.sources(id),
  trade_id bigint,
  outcome text not null check (outcome in ('win','loss','flat')),
  return_pct numeric,
  alpha_before numeric not null,
  beta_before numeric not null,
  alpha_after numeric not null,
  beta_after numeric not null,
  trust_before numeric not null,
  trust_after numeric not null,
  note text
);

create table if not exists anchor.news_items (
  id bigserial primary key,
  source_id text not null references anchor.sources(id),
  url text not null,
  title text not null,
  summary text,
  body_excerpt text,
  published_at timestamptz,
  fetched_at timestamptz not null default now(),
  tickers text[] not null default '{}',
  content_hash text not null unique,
  url_status int,
  url_verified boolean not null default false,
  url_verified_at timestamptz,
  url_final text,
  verify_note text,
  processed boolean not null default false,
  injection_suspect boolean not null default false
);
create unique index if not exists news_items_url_uq on anchor.news_items (url);
create index if not exists news_items_pub on anchor.news_items (published_at desc);
create index if not exists news_items_unprocessed on anchor.news_items (processed, published_at desc);

create table if not exists anchor.events (
  id bigserial primary key,
  news_id bigint not null references anchor.news_items(id),
  ticker text,
  company text,
  sector text,
  event_type text not null,
  direction text not null check (direction in ('up','down','none')),
  magnitude numeric not null default 0,
  confidence numeric not null default 0,
  summary text,
  quote text,
  model text,
  rules_event_type text,
  rules_agree boolean,
  injection_flag boolean not null default false,
  created_at timestamptz not null default now(),
  raw jsonb
);
create index if not exists events_news on anchor.events (news_id);
create index if not exists events_ticker on anchor.events (ticker, created_at desc);

create table if not exists anchor.plans (
  id bigserial primary key,
  trade_date date not null unique,
  created_at timestamptz not null default now(),
  status text not null default 'planned' check (status in ('planned','executing','done','quiet','skipped')),
  conditions_version int,
  summary text,
  quiet boolean not null default false,
  quiet_reason text,
  candidates jsonb not null default '[]',
  chosen jsonb not null default '[]',
  skipped jsonb not null default '[]',
  report_sent_at timestamptz
);

create table if not exists anchor.trades (
  id bigserial primary key,
  ticker text not null,
  plan_id bigint references anchor.plans(id),
  event_id bigint references anchor.events(id),
  news_id bigint references anchor.news_items(id),
  source_id text references anchor.sources(id),
  status text not null default 'planned' check (status in ('planned','submitted','open','closing','closed','cancelled','failed')),
  qty numeric not null default 0,
  planned_notional numeric,
  ref_price numeric,
  reason text not null,
  expected_direction text not null default 'up',
  conviction numeric,
  score numeric,
  entry_order_id text,
  entry_at timestamptz,
  entry_price numeric,
  stop_price numeric,
  target_price numeric,
  protective_order_id text,
  exit_by date,
  exit_order_id text,
  exit_at timestamptz,
  exit_price numeric,
  exit_reason text,
  pnl numeric,
  return_pct numeric,
  conditions_version int,
  learned boolean not null default false,
  note text,
  company text,
  event_type text,
  news_url text,
  news_title text,
  quote text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (qty >= 0)
);
create index if not exists trades_status on anchor.trades (status);
create index if not exists trades_ticker on anchor.trades (ticker);

create table if not exists anchor.orders (
  id bigserial primary key,
  alpaca_id text unique,
  client_order_id text unique,
  trade_id bigint references anchor.trades(id),
  symbol text not null,
  side text not null,
  qty numeric,
  notional numeric,
  type text,
  tif text,
  status text,
  filled_qty numeric,
  filled_avg_price numeric,
  submitted_at timestamptz,
  filled_at timestamptz,
  raw jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists anchor.snapshots (
  id bigserial primary key,
  ts timestamptz not null default now(),
  equity numeric not null,
  cash numeric not null,
  long_value numeric not null default 0,
  positions int not null default 0,
  buying_power numeric
);
create index if not exists snapshots_ts on anchor.snapshots (ts);

create table if not exists anchor.emails (
  id bigserial primary key,
  direction text not null check (direction in ('in','out')),
  kind text not null,
  message_id text,
  in_reply_to text,
  from_addr text,
  to_addr text,
  subject text,
  body text,
  html text,
  ts timestamptz not null default now(),
  status text not null default 'new',
  authorized boolean,
  intent text,
  applied jsonb,
  note text
);
create unique index if not exists emails_msgid_uq on anchor.emails (direction, message_id) where message_id is not null;

create table if not exists anchor.llm_calls (
  id bigserial primary key,
  ts timestamptz not null default now(),
  purpose text not null,
  model text not null,
  prompt_tokens int not null default 0,
  output_tokens int not null default 0,
  thought_tokens int not null default 0,
  cost_usd numeric not null default 0,
  latency_ms int,
  ok boolean not null default true,
  error text
);
create index if not exists llm_calls_ts on anchor.llm_calls (ts);

create table if not exists anchor.audit (
  id bigserial primary key,
  ts timestamptz not null default now(),
  kind text not null,
  message text not null,
  data jsonb
);
create index if not exists audit_ts on anchor.audit (ts desc);

create table if not exists anchor.job_runs (
  id bigserial primary key,
  job text not null,
  key text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  detail jsonb,
  unique (job, key)
);

create table if not exists anchor.families (
  id text primary key,
  name text not null,
  contact text not null,
  share_pct numeric not null check (share_pct > 0),
  token text not null unique
);
`,
  },
];
