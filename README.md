# 마니또 단어 게임 (BISL)

내 마니또를 떠올리게 하는 단어를 쓰면, 관리자가 미리 써둔 **마니또 설명 문장**과의
의미 유사도(Gemini 임베딩 코사인 유사도 × 100)를 알려주는 게임입니다.

- 하루 5단어 (KST 자정 초기화), 리더보드는 **오늘의 최고 단어 점수**
- 닉네임은 처음 고른 마니또로 고정 (관리자만 해제 가능)
- 금지어: 마니또 실명·성 뺀 이름·별명·영문명, 다른 멤버 이름, 정답 문장 속 단어
  - 금지어를 쓰면 이유는 알려주지 않고 기회 1번만 사라집니다 (정답 문장 단서 방지)
- 정답 문장과 채점은 Supabase 안에만 있고, GitHub에는 올라가지 않습니다

```
index.html / app.js / style.css / config.js   ← GitHub Pages (프론트엔드)
supabase/functions/api/                       ← Edge Function (채점·리더보드)
supabase/migrations/0001_init.sql             ← DB 스키마
supabase/seed.example.sql                     ← 멤버 입력 예시
```

## 설정 순서

### 1. Supabase
1. https://supabase.com 에서 새 프로젝트 생성
2. **SQL Editor**에서 `supabase/migrations/0001_init.sql` 실행
3. **SQL Editor**에서 `seed.example.sql`을 참고해 실제 멤버와 정답 문장 입력
   (실제 문장은 저장소에 커밋하지 마세요)
4. Gemini API 키 발급: https://aistudio.google.com/apikey
5. **Edge Functions → Secrets**에 `GEMINI_API_KEY` 추가

### 2. Edge Function 배포 (둘 중 하나)
- 로컬:
  ```bash
  supabase login
  supabase functions deploy api --project-ref <PROJECT_REF> --no-verify-jwt
  ```
- GitHub Actions: 저장소 **Settings → Secrets and variables → Actions**에
  `SUPABASE_ACCESS_TOKEN`(Supabase 계정 토큰)과 `SUPABASE_PROJECT_REF`를 넣으면
  `supabase/functions/**`가 바뀔 때마다 자동 배포됩니다. (Actions 탭에서 수동 실행도 가능)

### 3. 프론트엔드
1. `config.js`에 Supabase **Project URL**과 **anon(publishable) key** 입력 후 커밋
   (공개돼도 되는 값입니다. 테이블은 RLS로 잠겨 있어 이 키로는 직접 못 읽어요)
2. 저장소 **Settings → Pages → Deploy from a branch → main / (root)**

## 관리자 작업 (SQL Editor)
```sql
-- 닉네임의 마니또 고정 해제
delete from public.players where nickname = '닉네임';
-- 오늘 기록 초기화 (테스트용)
delete from public.guesses where day = (now() at time zone 'Asia/Seoul')::date;
-- 정답 문장 수정 (임베딩은 다음 채점 때 자동 재계산)
update public.members set sentences = array['새 문장 1', '새 문장 2'] where name = '이름';
```

## API
`/functions/v1/api/members` (GET), `/state?nickname=` (GET), `/guess` (POST `{nickname, member_id, word}`), `/leaderboard` (GET)
