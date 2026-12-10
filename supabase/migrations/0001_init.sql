-- 마니또 단어 게임 스키마
-- 모든 테이블은 RLS로 잠가두고, Edge Function(service role)만 접근합니다.

create table if not exists public.members (
  id         serial primary key,
  name       text not null unique,          -- 실명 (금지어로도 사용)
  aliases    text[] not null default '{}',  -- 별명·영문명 (금지어)
  sentences  text[] not null,               -- 정답 문장 (비공개)
  active     boolean not null default true,
  emb        jsonb,                         -- 정답 문장 임베딩 캐시 (자동 계산)
  emb_key    text
);

create table if not exists public.players (
  nickname   text primary key,
  member_id  int not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.guesses (
  id         bigserial primary key,
  nickname   text not null references public.players(nickname) on delete cascade,
  member_id  int not null references public.members(id) on delete cascade,
  day        date not null,                 -- KST 기준 날짜
  word       text not null,
  norm       text not null,
  score      real,                          -- 코사인 유사도 × 100 (금지어면 null)
  blocked    boolean not null default false,
  created_at timestamptz not null default now(),
  unique (nickname, day, norm)
);

create index if not exists guesses_day_score on public.guesses (day, score desc);

alter table public.members enable row level security;
alter table public.players enable row level security;
alter table public.guesses enable row level security;
-- 정책을 만들지 않으므로 anon/authenticated 키로는 읽기·쓰기 모두 불가

-- Edge Function(서버 키)만 테이블 접근
-- (프로젝트 생성 시 "Grant API access to new tables automatically"를 껐을 때 필요)
grant usage on schema public to service_role;
grant select, insert, update, delete on public.members, public.players, public.guesses to service_role;
grant usage, select on all sequences in schema public to service_role;
