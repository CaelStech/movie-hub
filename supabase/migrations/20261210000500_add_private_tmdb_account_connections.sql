create table if not exists public.user_tmdb_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  tmdb_account_id bigint,
  tmdb_username text,
  tmdb_session_id text,
  pending_request_token text,
  pending_expires_at timestamptz,
  connected_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (tmdb_session_id is null and tmdb_account_id is null) or
    (tmdb_session_id is not null and tmdb_account_id is not null)
  )
);

alter table public.user_tmdb_connections enable row level security;

revoke all on table public.user_tmdb_connections from public, anon, authenticated;
grant select, insert, update, delete on table public.user_tmdb_connections to service_role;

comment on table public.user_tmdb_connections is
  'Private TMDB account credentials and pending OAuth tokens; access only through the tmdb Edge Function.';
