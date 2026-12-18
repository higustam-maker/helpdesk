-- =====================================================================
-- IT HELPDESK - skema Supabase (PostgreSQL)
-- Cara pakai: Supabase Dashboard > SQL Editor > New query > tempel semua > Run
--
-- WAJIB: ganti 'admin@perusahaan.com' di bagian PALING BAWAH dengan email admin Anda
-- SEBELUM menjalankan, lalu buat user admin itu di Authentication > Users.
-- =====================================================================

-- ---------- tabel ----------
create table if not exists public.allowed_emails (
  email text primary key,
  name  text not null,
  role  text not null default 'user' check (role in ('user','admin'))
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name  text not null,
  role  text not null default 'user' check (role in ('user','admin')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.categories (
  id bigint generated always as identity primary key,
  name text not null unique,
  sla_hours int not null default 24 check (sla_hours > 0),
  active boolean not null default true
);

create table if not exists public.tickets (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles(id),
  category_id bigint not null references public.categories(id),
  title text not null check (char_length(title) between 1 and 150),
  description text not null check (char_length(description) between 1 and 5000),
  priority text not null default 'Sedang' check (priority in ('Rendah','Sedang','Tinggi')),
  status text not null default 'Open' check (status in ('Open','On Proses','Done','Close')),
  sla_hours int not null default 24,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tickets_user_idx on public.tickets(user_id);
create index if not exists tickets_created_idx on public.tickets(created_at);

create table if not exists public.comments (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references public.tickets(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id),
  author_name text not null default '',
  author_role text not null default 'user',
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index if not exists comments_ticket_idx on public.comments(ticket_id);

-- ---------- fungsi bantu ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                 where id = auth.uid() and role = 'admin' and active);
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active);
$$;

-- ---------- trigger ----------
-- Hanya email yang didaftarkan admin (allowed_emails) yang boleh membuat akun.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare a public.allowed_emails;
begin
  select * into a from public.allowed_emails where lower(email) = lower(new.email);
  if not found then
    raise exception 'Email % belum didaftarkan oleh administrator', new.email;
  end if;
  insert into public.profiles(id, email, name, role)
  values (new.id, lower(new.email), a.name, a.role);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- SLA diambil dari kategori (tidak bisa dipalsukan dari browser); status awal selalu Open.
create or replace function public.ticket_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select sla_hours into new.sla_hours from public.categories
   where id = new.category_id and active;
  if not found then raise exception 'Kategori tidak valid'; end if;
  new.status := 'Open';
  new.created_at := now();
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists tickets_bi on public.tickets;
create trigger tickets_bi before insert on public.tickets
  for each row execute function public.ticket_before_insert();

create or replace function public.ticket_before_update() returns trigger
language plpgsql as $$
begin
  -- admin hanya boleh mengubah status
  new.user_id := old.user_id; new.category_id := old.category_id;
  new.title := old.title; new.description := old.description;
  new.priority := old.priority; new.sla_hours := old.sla_hours;
  new.created_at := old.created_at; new.updated_at := now();
  return new;
end $$;
drop trigger if exists tickets_bu on public.tickets;
create trigger tickets_bu before update on public.tickets
  for each row execute function public.ticket_before_update();

create or replace function public.comment_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.profiles; t public.tickets;
begin
  select * into p from public.profiles where id = auth.uid();
  select * into t from public.tickets where id = new.ticket_id;
  if t.status = 'Close' then raise exception 'Tiket sudah ditutup'; end if;
  new.user_id := auth.uid();
  new.author_name := p.name;
  new.author_role := p.role;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists comments_bi on public.comments;
create trigger comments_bi before insert on public.comments
  for each row execute function public.comment_before_insert();

-- ---------- Row Level Security ----------
alter table public.allowed_emails enable row level security;
alter table public.profiles       enable row level security;
alter table public.categories     enable row level security;
alter table public.tickets        enable row level security;
alter table public.comments       enable row level security;

-- allowed_emails: hanya admin
drop policy if exists ae_admin on public.allowed_emails;
create policy ae_admin on public.allowed_emails for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- profiles: lihat milik sendiri atau (admin) semua; admin boleh ubah (aktif/nonaktif)
drop policy if exists pr_select on public.profiles;
create policy pr_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists pr_update on public.profiles;
create policy pr_update on public.profiles for update to authenticated
  using (public.is_admin() and role = 'user') with check (public.is_admin() and role = 'user');

-- categories: semua user login boleh baca; hanya admin menulis
drop policy if exists cat_select on public.categories;
create policy cat_select on public.categories for select to authenticated using (true);
drop policy if exists cat_write on public.categories;
create policy cat_write on public.categories for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- tickets
drop policy if exists tk_select on public.tickets;
create policy tk_select on public.tickets for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists tk_insert on public.tickets;
create policy tk_insert on public.tickets for insert to authenticated
  with check (user_id = auth.uid() and public.is_active_user());
drop policy if exists tk_update on public.tickets;
create policy tk_update on public.tickets for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- comments
drop policy if exists cm_select on public.comments;
create policy cm_select on public.comments for select to authenticated
  using (exists (select 1 from public.tickets t where t.id = ticket_id
                 and (t.user_id = auth.uid() or public.is_admin())));
drop policy if exists cm_insert on public.comments;
create policy cm_insert on public.comments for insert to authenticated
  with check (public.is_active_user() and exists (select 1 from public.tickets t
                 where t.id = ticket_id and (t.user_id = auth.uid() or public.is_admin())));

-- ---------- hak akses tabel (RLS yang membatasi baris) ----------
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.allowed_emails, public.categories to authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update on public.tickets to authenticated;
grant select, insert on public.comments to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on public.allowed_emails, public.profiles, public.categories,
              public.tickets, public.comments from anon;

-- ---------- data awal ----------
insert into public.categories(name, sla_hours) values
  ('Jaringan / Internet', 8), ('Hardware', 24), ('Software / Aplikasi', 24),
  ('Akun & Password', 4), ('Lainnya', 48)
on conflict (name) do nothing;

-- !!! GANTI EMAIL & NAMA DI BAWAH INI dengan admin Anda !!!
insert into public.allowed_emails(email, name, role)
values ('it@hasfoods.co.id', 'Administrator', 'admin')
on conflict (email) do nothing;
