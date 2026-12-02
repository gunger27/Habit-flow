-- Idempotent upgrade for flexible habit schedules and one-off tasks.
-- Run this in the Supabase SQL Editor after the quantity-habit migration.
alter table public.habits add column if not exists record_type text not null default 'habit';
alter table public.habits add column if not exists description text not null default '';
alter table public.habits add column if not exists due_date date;
alter table public.habits add column if not exists frequency_type text not null default 'daily';
alter table public.habits add column if not exists weekdays integer[] not null default '{}'::integer[];
alter table public.habits add column if not exists weekly_target integer not null default 3;

-- Existing interval-based habits should keep the same schedule after migration.
update public.habits set frequency_type = 'interval' where frequency_type = 'daily' and interval_days > 1;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'habits_record_type_check' and conrelid = 'public.habits'::regclass) then
    alter table public.habits add constraint habits_record_type_check check (record_type in ('habit', 'task'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'habits_frequency_type_check' and conrelid = 'public.habits'::regclass) then
    alter table public.habits add constraint habits_frequency_type_check check (frequency_type in ('daily', 'weekdays', 'weekly_count', 'interval'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'habits_weekdays_check' and conrelid = 'public.habits'::regclass) then
    alter table public.habits add constraint habits_weekdays_check check (weekdays <@ array[1,2,3,4,5,6,7]::integer[] and (frequency_type <> 'weekdays' or cardinality(weekdays) > 0));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'habits_weekly_target_check' and conrelid = 'public.habits'::regclass) then
    alter table public.habits add constraint habits_weekly_target_check check (weekly_target between 1 and 7);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'habits_description_length_check' and conrelid = 'public.habits'::regclass) then
    alter table public.habits add constraint habits_description_length_check check (char_length(description) <= 500);
  end if;
end $$;

-- Preserve new fields if a device with an older client updates the same row.
create or replace function public.preserve_quantity_data_from_legacy_clients()
returns trigger
language plpgsql
as $$
declare
  entry record;
begin
  if tg_op = 'UPDATE' and old.client_schema < 3 then
    new.record_type := old.record_type;
    new.description := old.description;
    new.due_date := old.due_date;
    new.frequency_type := old.frequency_type;
    new.weekdays := old.weekdays;
    new.weekly_target := old.weekly_target;
    if old.tracking_type = 'quantity' and old.client_schema < 2 then
      new.tracking_type := old.tracking_type;
      new.unit := old.unit;
      new.daily_target := old.daily_target;
    end if;
    for entry in select key, value from jsonb_each(coalesce(old.completions, '{}'::jsonb)) loop
      if (old.tracking_type = 'quantity' and jsonb_typeof(entry.value) = 'object' and (entry.value ? 'value' or entry.value->>'deleted' = 'true'))
        or (old.record_type = 'task' and entry.key = '__task__') then
        new.completions := coalesce(new.completions, '{}'::jsonb) || jsonb_build_object(entry.key, entry.value);
      end if;
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists habits_preserve_quantity_data on public.habits;
create trigger habits_preserve_quantity_data
  before update on public.habits
  for each row execute function public.preserve_quantity_data_from_legacy_clients();
