-- 설명 속 단어를 그대로 쓴 경우 가짜 점수를 돌려주고 기록만 남김
alter table public.guesses add column if not exists decoy boolean not null default false;
