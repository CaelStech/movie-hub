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
  status text not null default 'plan_to_watch'
    check (status in ('plan_to_watch', 'watching', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, tmdb_id)
);

create index if not exists user_tmdb_titles_user_status_idx
  on public.user_tmdb_titles (user_id, status);

alter table public.user_tmdb_titles enable row level security;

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

grant select, insert, update, delete on public.user_tmdb_titles to authenticated;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists user_tmdb_titles_set_updated_at on public.user_tmdb_titles;
create trigger user_tmdb_titles_set_updated_at
before update on public.user_tmdb_titles
for each row execute function public.set_updated_at();
