// Supabase Edge Function: /functions/v1/api/{members|state|guess|leaderboard}
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  bestSimilarity,
  checkBanned,
  DAILY_LIMIT,
  kstToday,
  l2normalize,
  type Member,
  normalize,
  validateNickname,
  validateWord,
} from "./logic.ts";

const GEMINI_MODEL = "gemini-embedding-001";
const DIM = 768;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

// 서버 전용 키: 새 secret 키(SUPABASE_SECRET_KEYS.default) 우선, 없으면 레거시 service_role
function serverKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys?.default) return keys.default;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}

const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey(), {
  auth: { persistSession: false },
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---------- Gemini 임베딩 ----------
async function embed(text: string): Promise<number[]> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new HttpError(500, "GEMINI_API_KEY가 설정되지 않았어요.");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:embedContent`;
  const base = { model: `models/${GEMINI_MODEL}`, content: { parts: [{ text }] } };
  const cfg = { taskType: "SEMANTIC_SIMILARITY", outputDimensionality: DIM };
  // 신규 형식(embedContentConfig) → 실패 시 구형(top-level) 형식으로 재시도
  for (const body of [{ ...base, embedContentConfig: cfg }, { ...base, ...cfg }]) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
    });
    if (r.ok) {
      const j = await r.json();
      const v = j?.embedding?.values ?? j?.embeddings?.[0]?.values;
      if (Array.isArray(v) && v.length) return l2normalize(v);
    } else if (r.status !== 400) {
      throw new HttpError(502, `임베딩 API 오류 (${r.status})`);
    }
  }
  throw new HttpError(502, "임베딩 API 응답을 해석하지 못했어요.");
}

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 정답 문장 임베딩 (문장이 바뀌었을 때만 다시 계산해 캐시) */
async function sentenceVectors(m: Member & { emb: number[][] | null; emb_key: string | null }) {
  const key = await sha(`${GEMINI_MODEL}:${DIM}:${JSON.stringify(m.sentences)}`);
  if (m.emb && m.emb_key === key) return m.emb;
  const vecs: number[][] = [];
  for (const s of m.sentences) vecs.push(await embed(s));
  await db.from("members").update({ emb: vecs, emb_key: key }).eq("id", m.id);
  return vecs;
}

// ---------- 핸들러 ----------
async function listMembers() {
  const { data, error } = await db.from("members").select("id,name").eq("active", true).order("name");
  if (error) throw new HttpError(500, error.message);
  return data;
}

async function todaysGuesses(nickname: string, day: string) {
  const { data, error } = await db
    .from("guesses")
    .select("word,norm,score,blocked,created_at")
    .eq("nickname", nickname)
    .eq("day", day)
    .order("created_at");
  if (error) throw new HttpError(500, error.message);
  return data ?? [];
}

async function state(nickname: string) {
  const err = validateNickname(nickname);
  if (err) throw new HttpError(400, err);
  const day = kstToday();
  const g = await todaysGuesses(nickname.trim(), day);
  return {
    day,
    limit: DAILY_LIMIT,
    used: g.length,
    guesses: g.map(({ word, score, blocked }) => ({ word, score, blocked })),
  };
}

async function guess(body: { nickname?: unknown; member_id?: unknown; word?: unknown }) {
  const nErr = validateNickname(body.nickname);
  if (nErr) throw new HttpError(400, nErr);
  const wErr = validateWord(body.word);
  if (wErr) throw new HttpError(400, wErr);
  const nickname = (body.nickname as string).trim();
  const word = (body.word as string).trim();
  const memberId = Number(body.member_id);
  if (!Number.isInteger(memberId)) throw new HttpError(400, "마니또를 선택해 주세요.");

  const { data: members, error: mErr } = await db
    .from("members")
    .select("id,name,aliases,sentences,emb,emb_key")
    .eq("active", true);
  if (mErr) throw new HttpError(500, mErr.message);
  const target = members!.find((m) => m.id === memberId);
  if (!target) throw new HttpError(400, "없는 멤버예요.");

  // 닉네임 ↔ 마니또 고정
  const { data: player } = await db.from("players").select("member_id").eq("nickname", nickname).maybeSingle();
  if (!player) {
    const { error } = await db.from("players").insert({ nickname, member_id: memberId });
    if (error && error.code !== "23505") throw new HttpError(500, error.message);
    if (error) {
      const { data: p2 } = await db.from("players").select("member_id").eq("nickname", nickname).single();
      if (p2!.member_id !== memberId) throw new HttpError(409, "이 닉네임은 이미 다른 마니또로 시작했어요.");
    }
  } else if (player.member_id !== memberId) {
    throw new HttpError(409, "이 닉네임은 이미 다른 마니또로 시작했어요. 바꾸려면 관리자에게 말해 주세요.");
  }

  const day = kstToday();
  const prev = await todaysGuesses(nickname, day);
  const norm = normalize(word);
  const dup = prev.find((g) => g.norm === norm);
  if (dup) {
    return { duplicate: true, word: dup.word, score: dup.score, blocked: dup.blocked, used: prev.length, limit: DAILY_LIMIT };
  }
  if (prev.length >= DAILY_LIMIT) throw new HttpError(429, "오늘의 5단어를 모두 썼어요. 내일 다시 도전해 주세요!");

  // 금지어: 기회는 소모되고, 어떤 이유인지는 알려주지 않음 (정답 문장 단서 방지)
  const banned = checkBanned(word, target as Member, members as Member[]);
  let score: number | null = null;
  if (!banned) {
    const [wv, sv] = await Promise.all([embed(word), sentenceVectors(target as never)]);
    score = Math.round(bestSimilarity(wv, sv) * 10000) / 100; // 코사인 × 100, 소수점 2자리
  }
  const { error: gErr } = await db.from("guesses").insert({
    nickname, member_id: memberId, day, word, norm, score, blocked: !!banned,
  });
  if (gErr) {
    if (gErr.code === "23505") throw new HttpError(409, "이미 입력한 단어예요.");
    throw new HttpError(500, gErr.message);
  }
  return { word, score, blocked: !!banned, used: prev.length + 1, limit: DAILY_LIMIT };
}

async function leaderboard() {
  const day = kstToday();
  const { data, error } = await db
    .from("guesses")
    .select("nickname,word,score,created_at")
    .eq("day", day)
    .eq("blocked", false)
    .order("score", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1000);
  if (error) throw new HttpError(500, error.message);
  const seen = new Set<string>();
  const rows = [];
  for (const r of data ?? []) {
    if (seen.has(r.nickname)) continue;
    seen.add(r.nickname);
    rows.push({ nickname: r.nickname, word: r.word, score: r.score });
    if (rows.length >= 50) break;
  }
  return { day, rows };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = new URL(req.url);
    const parts = url.pathname.split("/").filter(Boolean);
    const route = parts[parts.indexOf("api") + 1] ?? "";
    if (req.method === "GET" && route === "members") return json(await listMembers());
    if (req.method === "GET" && route === "state") return json(await state(url.searchParams.get("nickname") ?? ""));
    if (req.method === "GET" && route === "leaderboard") return json(await leaderboard());
    if (req.method === "POST" && route === "guess") return json(await guess(await req.json()));
    return json({ error: "not found" }, 404);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    console.error(e);
    return json({ error: e instanceof Error ? e.message : String(e) }, status);
  }
});
