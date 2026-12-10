// Supabase Edge Function: /functions/v1/api/{members|state|guess|leaderboard}
// 마니띠가 자기 이름으로 들어와, 자기 마니또를 설명한 문장에 가까운 단어를 맞힙니다.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  bestSimilarity,
  checkBanned,
  DAILY_LIMIT,
  kstToday,
  l2normalize,
  type Member,
  normalize,
  validateWord,
} from "./logic.ts";

const GEMINI_MODEL = "gemini-embedding-001";
const DIM = 768;
// 설명 속 단어에 돌려줄 가짜 점수 범위 (무관한 단어가 보통 받는 점수대)
const DECOY_MIN = 56;
const DECOY_MAX = 64;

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

type Row = Member & { active: boolean; manitto_id: number | null; emb: number[][] | null; emb_key: string | null };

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
async function sentenceVectors(m: Row) {
  const key = await sha(`${GEMINI_MODEL}:${DIM}:${JSON.stringify(m.sentences)}`);
  if (m.emb && m.emb_key === key) return m.emb;
  const vecs: number[][] = [];
  for (const s of m.sentences) vecs.push(await embed(s));
  await db.from("members").update({ emb: vecs, emb_key: key }).eq("id", m.id);
  return vecs;
}

// ---------- 데이터 ----------
async function allMembers(): Promise<Row[]> {
  const { data, error } = await db
    .from("members")
    .select("id,name,aliases,sentences,active,manitto_id,emb,emb_key");
  if (error) throw new HttpError(500, error.message);
  return (data ?? []) as Row[];
}

function parsePlayerId(v: unknown): number {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "이름을 선택해 주세요.");
  return id;
}

async function todaysGuesses(playerId: number, day: string) {
  const { data, error } = await db
    .from("guesses")
    .select("word,norm,score,blocked,created_at")
    .eq("player_id", playerId)
    .eq("day", day)
    .order("created_at");
  if (error) throw new HttpError(500, error.message);
  return data ?? [];
}

// ---------- 핸들러 ----------
async function listMembers() {
  const { data, error } = await db.from("members").select("id,name").eq("active", true).order("name");
  if (error) throw new HttpError(500, error.message);
  return data;
}

async function state(playerIdRaw: string | null) {
  const playerId = parsePlayerId(playerIdRaw);
  const day = kstToday();
  const g = await todaysGuesses(playerId, day);
  return {
    day,
    limit: DAILY_LIMIT,
    used: g.length,
    guesses: g.map(({ word, score, blocked }) => ({ word, score, blocked })),
  };
}

async function guess(body: { player_id?: unknown; word?: unknown }) {
  const playerId = parsePlayerId(body.player_id);
  const wErr = validateWord(body.word);
  if (wErr) throw new HttpError(400, wErr);
  const word = (body.word as string).trim();

  const members = await allMembers();
  const player = members.find((m) => m.id === playerId && m.active);
  if (!player) throw new HttpError(400, "없는 멤버예요.");
  const target = members.find((m) => m.id === player.manitto_id);
  if (!target) throw new HttpError(409, "아직 마니또가 배정되지 않았어요. 관리자에게 말해 주세요.");
  if (!target.sentences?.length) {
    throw new HttpError(409, "관리자가 아직 마니또 설명을 등록하지 않았어요. 조금만 기다려 주세요!");
  }

  const day = kstToday();
  const prev = await todaysGuesses(playerId, day);
  const norm = normalize(word);
  const dup = prev.find((g) => g.norm === norm);
  if (dup) {
    return { duplicate: true, word: dup.word, score: dup.score, blocked: dup.blocked, used: prev.length, limit: DAILY_LIMIT };
  }
  if (prev.length >= DAILY_LIMIT) throw new HttpError(429, `오늘의 ${DAILY_LIMIT}번 기회를 모두 썼어요. 내일 다시 도전해 주세요!`);

  // 이름·별명: 차단 (기회 소모)
  // 설명 속 단어: 차단하면 설명에 있다는 게 드러나므로, 무관한 단어 수준의 가짜 점수를 돌려줌
  const reason = checkBanned(word, target, members);
  const blocked = reason === "name";
  const decoy = reason === "sentence";
  let score: number | null = null;
  if (decoy) {
    score = Math.round((DECOY_MIN + Math.random() * (DECOY_MAX - DECOY_MIN)) * 100) / 100;
  } else if (!blocked) {
    const [wv, sv] = await Promise.all([embed(word), sentenceVectors(target)]);
    score = Math.round(bestSimilarity(wv, sv) * 10000) / 100; // 코사인 × 100, 소수점 2자리
  }
  const { error: gErr } = await db.from("guesses").insert({
    player_id: playerId, target_id: target.id, day, word, norm, score, blocked, decoy,
  });
  if (gErr) {
    if (gErr.code === "23505") throw new HttpError(409, "이미 입력한 단어예요.");
    throw new HttpError(500, gErr.message);
  }
  return { word, score, blocked, used: prev.length + 1, limit: DAILY_LIMIT };
}

/** 오늘의 최고 점수 (이름 + 점수만, 단어는 비공개) */
async function leaderboard() {
  const day = kstToday();
  const [{ data, error }, names] = await Promise.all([
    db.from("guesses")
      .select("player_id,score,created_at")
      .eq("day", day)
      .eq("blocked", false)
      .order("score", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1000),
    db.from("members").select("id,name"),
  ]);
  if (error) throw new HttpError(500, error.message);
  const nameOf = new Map((names.data ?? []).map((m) => [m.id, m.name]));
  const seen = new Set<number>();
  const rows = [];
  for (const r of data ?? []) {
    if (seen.has(r.player_id)) continue;
    seen.add(r.player_id);
    rows.push({ name: nameOf.get(r.player_id) ?? "?", score: r.score });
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
    if (req.method === "GET" && route === "state") return json(await state(url.searchParams.get("player_id")));
    if (req.method === "GET" && route === "leaderboard") return json(await leaderboard());
    if (req.method === "POST" && route === "guess") return json(await guess(await req.json()));
    return json({ error: "not found" }, 404);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    console.error(e);
    return json({ error: e instanceof Error ? e.message : String(e) }, status);
  }
});
