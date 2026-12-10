// 순수 로직: 금지어 판정, 코사인 유사도, KST 날짜. (Deno / Node 양쪽에서 테스트 가능)

export type Member = {
  id: number;
  name: string;
  aliases: string[];
  sentences: string[];
};

// 한국어 조사·어미 (긴 것부터 검사)
const JOSA = [
  "이랑", "에서", "에게", "한테", "으로", "까지", "부터", "처럼", "보다", "하고",
  "입니다", "이에요", "예요", "이다", "해요", "하는", "했던",
  "은", "는", "이", "가", "을", "를", "에", "의", "와", "과", "도", "로", "랑", "만", "한", "함", "임",
];

export function normalize(s: string): string {
  return s.normalize("NFC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
}

export function stripJosa(tok: string): string {
  for (const j of JOSA) {
    if (tok.endsWith(j) && tok.length - j.length >= 2) return tok.slice(0, -j.length);
  }
  return tok;
}

const HANGUL_ONLY = /^[가-힣]+$/;

/** 이름 계열 금지어: 실명, 성 뺀 이름, 별명·영문명 (부분 포함도 차단) */
export function nameTerms(m: Member): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const n = normalize(s);
    if (n.length >= 2) out.add(n);
  };
  add(m.name);
  const n = normalize(m.name);
  if (HANGUL_ONLY.test(n) && n.length >= 3) add(n.slice(1)); // 한만영 → 만영
  for (const a of m.aliases ?? []) {
    add(a);
    // 영문명 "Manyoung Han" → "manyoung", "han"은 2글자 이상이면 추가
    for (const part of a.split(/\s+/)) add(part);
  }
  return [...out];
}

/** 정답 문장 속 단어 (정확히 일치하면 차단, 조사 제거 후 비교) */
export function sentenceTerms(m: Member): string[] {
  const out = new Set<string>();
  for (const s of m.sentences ?? []) {
    for (const raw of s.split(/[\s\p{P}\p{S}]+/u)) {
      const t = normalize(raw);
      if (t.length < 2) continue;
      out.add(t);
      out.add(stripJosa(t));
    }
  }
  return [...out].filter((t) => t.length >= 2);
}

export type BanReason = "name" | "sentence" | null;

/** target: 플레이어의 마니또, all: 전체 멤버 (다른 멤버 이름도 차단) */
export function checkBanned(word: string, target: Member, all: Member[]): BanReason {
  const w = normalize(word);
  const ws = stripJosa(w);
  for (const m of all) {
    for (const t of nameTerms(m)) {
      // 짧은 영문(han, kim 등)은 완전 일치만, 나머지는 부분 포함도 차단
      const shortLatin = /^[a-z0-9]+$/.test(t) && t.length < 4;
      if (shortLatin ? w === t : w.includes(t)) return "name";
    }
  }
  const st = new Set(sentenceTerms(target));
  if (st.has(w) || st.has(ws)) return "sentence";
  return null;
}

export function validateWord(word: unknown): string | null {
  if (typeof word !== "string") return "단어를 입력해 주세요.";
  const w = word.trim();
  if (w.length < 1) return "단어를 입력해 주세요.";
  if (w.length > 20) return "20자 이내로 입력해 주세요.";
  if (normalize(w).length < 1) return "글자가 포함되어야 해요.";
  return null;
}

export function validateNickname(nick: unknown): string | null {
  if (typeof nick !== "string") return "닉네임을 입력해 주세요.";
  const n = nick.trim();
  if (n.length < 2 || n.length > 12) return "닉네임은 2~12자로 입력해 주세요.";
  return null;
}

export function l2normalize(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

/** 단어 vs 정답 문장들: 가장 높은 코사인 유사도 */
export function bestSimilarity(wordVec: number[], sentenceVecs: number[][]): number {
  let best = -1;
  for (const s of sentenceVecs) best = Math.max(best, cosine(wordVec, s));
  return best;
}

/** KST 기준 오늘 날짜 YYYY-MM-DD */
export function kstToday(now: Date = new Date()): string {
  const k = new Date(now.getTime() + 9 * 3600 * 1000);
  return k.toISOString().slice(0, 10);
}

export const DAILY_LIMIT = 3;
