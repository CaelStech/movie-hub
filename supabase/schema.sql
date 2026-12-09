create table if not exists public.titles (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  type text not null check (type in ('movie', 'series')),
  genre text,
  release_year integer check (release_year is null or release_year between 1888 and 2200),
  runtime_minutes integer check (runtime_minutes is null or runtime_minutes >= 0),
  rating numeric(3, 1) check (rating is null or rating between 0 and 10),
  description text,
  poster_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.episodes (
  id uuid primary key default gen_random_uuid(),
  title_id uuid not null references public.titles (id) on delete cascade,
  season_number integer not null check (season_number > 0),
  episode_number integer not null check (episode_number > 0),
  title text not null,
  runtime_minutes integer check (runtime_minutes is null or runtime_minutes >= 0),
  created_at timestamptz not null default now(),
  unique (title_id, season_number, episode_number)
);

create table if not exists public.user_library (
  user_id uuid not null references auth.users (id) on delete cascade,
  title_id uuid not null references public.titles (id) on delete cascade,
  status text not null default 'plan_to_watch'
    check (status in ('plan_to_watch', 'watching', 'completed')),
  progress_minutes integer not null default 0 check (progress_minutes >= 0),
  personal_rating numeric(3, 1)
    check (personal_rating is null or personal_rating between 0 and 10),
  review text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, title_id)
);

create table if not exists public.user_tmdb_titles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  tmdb_id bigint not null check (tmdb_id > 0),
  title text not null,
  type text not null check (type in ('movie', 'series')),
  genre text,
  release_year integer check (release_year is null or release_year between 1888 and 2200),
  runtime_minutes integer check (runtime_minutes is null or runtime_minutes >= 0),
  rating numeric(3, 1) check (rating is null or rating between 0 and 10),
  description text,
  poster_url text,
  personal_rating numeric(2, 1) constraint user_tmdb_titles_personal_rating_range
    check (personal_rating is null or personal_rating between 0 and 5),
  status text not null default 'plan_to_watch'
    check (status in ('plan_to_watch', 'watching', 'completed')),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, tmdb_id)
);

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

create index if not exists episodes_title_order_idx
  on public.episodes (title_id, season_number, episode_number);
create index if not exists user_library_user_status_idx
  on public.user_library (user_id, status);
create index if not exists user_tmdb_titles_user_status_idx
  on public.user_tmdb_titles (user_id, status);
create index if not exists user_tmdb_titles_user_completed_at_idx
  on public.user_tmdb_titles (user_id, completed_at desc)
  where status = 'completed';

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.set_user_tmdb_title_completed_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'completed' and new.completed_at is null then
    if tg_op = 'UPDATE' then
      new.completed_at := old.completed_at;
    end if;
    if new.completed_at is null then
      new.completed_at := now();
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists user_library_set_updated_at on public.user_library;
create trigger user_library_set_updated_at
before update on public.user_library
for each row execute function public.set_updated_at();

drop trigger if exists user_tmdb_titles_set_completed_at on public.user_tmdb_titles;
create trigger user_tmdb_titles_set_completed_at
before insert or update on public.user_tmdb_titles
for each row execute function public.set_user_tmdb_title_completed_at();

drop trigger if exists user_tmdb_titles_set_updated_at on public.user_tmdb_titles;
create trigger user_tmdb_titles_set_updated_at
before update on public.user_tmdb_titles
for each row execute function public.set_updated_at();

alter table public.titles enable row level security;
alter table public.episodes enable row level security;
alter table public.user_library enable row level security;
alter table public.user_tmdb_titles enable row level security;
alter table public.user_tmdb_connections enable row level security;

drop policy if exists "Anyone can read titles" on public.titles;
create policy "Anyone can read titles"
  on public.titles for select
  using (true);

drop policy if exists "Anyone can read episodes" on public.episodes;
create policy "Anyone can read episodes"
  on public.episodes for select
  using (true);

drop policy if exists "Users can read their library" on public.user_library;
create policy "Users can read their library"
  on public.user_library for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add to their library" on public.user_library;
create policy "Users can add to their library"
  on public.user_library for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their library" on public.user_library;
create policy "Users can update their library"
  on public.user_library for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can remove from their library" on public.user_library;
create policy "Users can remove from their library"
  on public.user_library for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can read their TMDB titles" on public.user_tmdb_titles;
create policy "Users can read their TMDB titles"
  on public.user_tmdb_titles for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their TMDB titles" on public.user_tmdb_titles;
create policy "Users can add their TMDB titles"
  on public.user_tmdb_titles for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their TMDB titles" on public.user_tmdb_titles;
create policy "Users can update their TMDB titles"
  on public.user_tmdb_titles for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can remove their TMDB titles" on public.user_tmdb_titles;
create policy "Users can remove their TMDB titles"
  on public.user_tmdb_titles for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select on public.titles, public.episodes to anon, authenticated;
grant select, insert, update, delete on public.user_library to authenticated;
grant select, insert, update, delete on public.user_tmdb_titles to authenticated;

revoke all on table public.user_tmdb_connections from public, anon, authenticated;
grant select, insert, update, delete on table public.user_tmdb_connections to service_role;

comment on table public.user_tmdb_connections is
  'Private TMDB account credentials and pending OAuth tokens; access only through the tmdb Edge Function.';
