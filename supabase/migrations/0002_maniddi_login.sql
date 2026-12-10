-- 구조 변경: 마니띠가 자기 이름으로 들어와 "내 마니또" 설명에 가까운 단어를 맞힘
-- members.manitto_id = 이 사람(마니띠)의 마니또. 짝 정보는 DB에만 둡니다 (저장소에 커밋 금지).

drop table if exists public.guesses;
drop table if exists public.players;

alter table public.members add column if not exists manitto_id int references public.members(id);
alter table public.members alter column sentences set default '{}';

create table public.guesses (
  id         bigserial primary key,
  player_id  int not null references public.members(id) on delete cascade,  -- 마니띠
  target_id  int not null references public.members(id) on delete cascade,  -- 그 사람의 마니또
  day        date not null,                 -- KST 기준 날짜
  word       text not null,
  norm       text not null,
  score      real,                          -- 코사인 유사도 × 100 (금지어면 null)
  blocked    boolean not null default false,
  created_at timestamptz not null default now(),
  unique (player_id, day, norm)
);

create index guesses_day_score on public.guesses (day, score desc);
alter table public.guesses enable row level security;

grant select, insert, update, delete on public.members, public.guesses to service_role;
grant usage, select on all sequences in schema public to service_role;
