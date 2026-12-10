-- ClassCheck: assignments, student submissions, Pangram results and grades.
create table if not exists assignments (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  instructions text not null default '',
  points int not null default 100,
  due_date date,
  created_at timestamptz not null default now()
);

create table if not exists submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references assignments(id) on delete cascade,
  student_name text not null,
  body text not null,
  word_count int not null default 0,
  status text not null default 'turned_in' check (status in ('turned_in','checking','checked','check_failed','returned')),
  pangram jsonb,
  ai_share numeric,
  prediction text,
  check_error text,
  grade int,
  feedback text,
  flagged_for_talk boolean not null default false,
  submitted_at timestamptz not null default now(),
  returned_at timestamptz
);
create index if not exists submissions_assignment_idx on submissions(assignment_id);

-- Demo access: no sign-in yet, so the anon role can read and write.
-- Replace with teacher-scoped policies once Supabase Auth is added.
alter table assignments enable row level security;
alter table submissions enable row level security;
drop policy if exists "demo anon all" on assignments;
drop policy if exists "demo anon all" on submissions;
create policy "demo anon all" on assignments for all to anon, authenticated using (true) with check (true);
create policy "demo anon all" on submissions for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on assignments, submissions to anon, authenticated;

-- Realtime: the teacher's list updates live as the edge function writes each result.
alter publication supabase_realtime add table submissions;
