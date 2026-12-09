alter table public.user_tmdb_titles
  add column if not exists personal_rating numeric(2, 1),
  add column if not exists completed_at timestamptz;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.user_tmdb_titles'::regclass
      and conname = 'user_tmdb_titles_personal_rating_range'
  ) then
    alter table public.user_tmdb_titles
      add constraint user_tmdb_titles_personal_rating_range
      check (personal_rating is null or personal_rating between 0 and 5);
  end if;
end;
$$;

update public.user_tmdb_titles
set completed_at = coalesce(updated_at, created_at, now())
where status = 'completed'
  and completed_at is null;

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

drop trigger if exists user_tmdb_titles_set_completed_at on public.user_tmdb_titles;
create trigger user_tmdb_titles_set_completed_at
before insert or update on public.user_tmdb_titles
for each row execute function public.set_user_tmdb_title_completed_at();

create index if not exists user_tmdb_titles_user_completed_at_idx
  on public.user_tmdb_titles (user_id, completed_at desc)
  where status = 'completed';
