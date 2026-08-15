-- PropFlow POC schema (Supabase / Postgres).
-- Trimmed to what the POC reads/writes; mirrors the data model in the proposal.
-- External ids (Rent Manager, Microsoft Graph) carry unique constraints so every
-- sync and every result write is an idempotent upsert, not a duplicate.

create table if not exists orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  rent_manager_location_id text,
  created_at timestamptz not null default now()
);

-- synced from Rent Manager (source of record)
create table if not exists properties (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  rm_property_id text unique not null,
  name text,
  address text
);

create table if not exists units (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  rm_unit_id text unique not null,
  property_id uuid references properties(id),
  unit_number text
);

create table if not exists leases (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  rm_lease_id text unique not null,
  unit_id uuid references units(id),
  tenant_name text,
  start_date date,
  end_date date,
  status text,
  responsibility_terms jsonb,   -- structured slice we can parse
  lease_doc_url text            -- raw PDF for clause-level grounding
);

create table if not exists charges (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  rm_charge_id text unique not null,
  property_id uuid references properties(id),
  unit_id uuid references units(id),
  gl_account text,
  utility_type text,
  period date,
  amount numeric,
  source_doc_url text
);

-- email intake (Microsoft Graph)
create table if not exists emails (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  graph_message_id text unique not null,
  mailbox text,
  received_at timestamptz,
  from_addr text,
  subject text,
  body_text text,
  status text default 'new'     -- new | triaged | needs_review | actioned
);

-- AI triage output (one row per email decision, fully auditable)
create table if not exists triage_results (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  graph_message_id text unique not null,      -- upsert key
  classification text,                        -- tenant | landlord | needs_info
  confidence numeric,
  lease_clause_ref text,
  rationale text,
  model text,
  status text,                                -- auto_approved | pending_review
  reviewer_id uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

-- utility anomalies (deterministic detection)
create table if not exists utility_costs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  property_id text,
  unit_id text,
  utility_type text,
  period date,
  amount numeric,
  source_charge_id text,
  unique (property_id, unit_id, utility_type, period)
);

create table if not exists anomalies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  property_id text,
  unit_id text,
  utility_type text,
  period date,
  method text,                                -- pct_change | zscore
  baseline numeric,
  observed numeric,
  delta_pct numeric,
  severity text,
  status text default 'open',
  reviewer_id uuid,
  created_at timestamptz not null default now(),
  unique (property_id, unit_id, utility_type, period)   -- upsert key
);

-- on-demand audit packages
create table if not exists audit_packages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  property_id text,
  period_start date,
  period_end date,
  status text,
  storage_path text,
  item_count int,
  generated_by text,
  created_at timestamptz not null default now()
);

-- operational / reliability tables
create table if not exists sync_state (
  entity text,
  org_id uuid references orgs(id),
  last_cursor text,
  last_run_at timestamptz,
  last_ok_at timestamptz,
  primary key (entity, org_id)
);

create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  kind text,
  idempotency_key text unique not null,
  payload jsonb,
  status text default 'queued',
  attempts int default 0,
  run_after timestamptz,
  locked_at timestamptz
);

create table if not exists dead_letter (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id),
  kind text,
  idempotency_key text,
  payload jsonb,
  error text,
  attempts int,
  created_at timestamptz not null default now()
);

-- NOTE: in the full build every tenant-scoped table has RLS enabled and an org policy;
-- workers write with the service_role (which bypasses RLS), reviewers read through it.
