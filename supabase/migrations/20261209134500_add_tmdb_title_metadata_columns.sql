
alter table public.user_tmdb_titles
  add column if not exists genre text,
  add column if not exists release_year integer
    check (release_year is null or release_year between 1888 and 2200),
  add column if not exists runtime_minutes integer
    check (runtime_minutes is null or runtime_minutes >= 0);
