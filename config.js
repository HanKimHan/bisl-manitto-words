// Supabase 프로젝트 설정 (브라우저용 공개 키라 공개돼도 괜찮습니다)
// 테이블은 RLS로 잠겨 있어 이 키로는 DB를 직접 읽거나 쓸 수 없고, Edge Function만 호출합니다.
window.MANITTO_CONFIG = {
  SUPABASE_URL: "https://wfnszknaqrqrmgmiqpem.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_G2lhQpkzVwCfUlmHt4IEtA_Yq8gMcAN",
};
