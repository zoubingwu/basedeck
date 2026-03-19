create table if not exists public.widgets (
  id serial primary key,
  name text not null
);

insert into public.widgets (name)
values ('alpha'), ('beta');
