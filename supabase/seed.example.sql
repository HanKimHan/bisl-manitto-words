-- 예시 멤버. 실제 멤버로 바꿔서 Supabase SQL Editor에서 실행하세요.
-- 이 파일은 공개 저장소에 올라가므로 실제 정답 문장은 여기에 쓰지 말고 SQL Editor에서만 입력하세요.

insert into public.members (name, aliases, sentences) values
  ('홍길동', array['길동이', 'Gildong Hong'],
   array['아침마다 아이스 아메리카노를 들고 출근하는 사람',
         '단백질 구조 예측 모델을 돌리느라 GPU를 독점하는 연구자']),
  ('김철수', array['철수형', 'Chulsoo'],
   array['점심 메뉴 고르는 데 30분 걸리는 사람',
         '주말마다 한강에서 자전거를 타는 운동광'])
on conflict (name) do update
  set aliases = excluded.aliases, sentences = excluded.sentences;

-- 마니또 짝: 김철수의 마니또는 홍길동 (김철수가 들어와서 홍길동 설명을 맞힘)
update public.members set manitto_id = (select id from public.members where name = '홍길동') where name = '김철수';
update public.members set manitto_id = (select id from public.members where name = '김철수') where name = '홍길동';

-- 관리자용 쿼리
-- 오늘 기록 초기화(테스트용):   delete from public.guesses where day = (now() at time zone 'Asia/Seoul')::date;
-- 멤버 숨기기:                  update public.members set active = false where name = '이름';
