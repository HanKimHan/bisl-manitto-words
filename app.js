(() => {
  const cfg = window.MANITTO_CONFIG || {};
  const API = `${(cfg.SUPABASE_URL || "").replace(/\/$/, "")}/functions/v1/api`;
  const HEADERS = cfg.SUPABASE_ANON_KEY
    ? { apikey: cfg.SUPABASE_ANON_KEY, Authorization: `Bearer ${cfg.SUPABASE_ANON_KEY}` }
    : {};

  const $ = (id) => document.getElementById(id);
  const el = {
    nickname: $("nickname"), member: $("member"), lockHint: $("lockHint"),
    form: $("guessForm"), word: $("word"), submit: $("submit"),
    remaining: $("remaining"), message: $("message"), mine: $("myGuesses"),
    board: document.querySelector("#board tbody"), refresh: $("refresh"),
  };

  // 브라우저 저장소 (실패해도 게임은 동작)
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  let state = { limit: 5, used: 0, guesses: [] };

  async function api(path, opts = {}) {
    const r = await fetch(`${API}/${path}`, {
      ...opts,
      headers: { ...HEADERS, ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.headers || {}) },
    });
    let body = null;
    try { body = await r.json(); } catch {}
    if (!r.ok) throw new Error(body?.error || `요청 실패 (${r.status})`);
    return body;
  }

  function say(text, kind = "") {
    el.message.textContent = text;
    el.message.className = kind;
  }

  const nick = () => el.nickname.value.trim();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (x) => (x == null ? "-" : Number(x).toFixed(2));

  function renderMine() {
    const left = Math.max(0, state.limit - state.used);
    el.remaining.textContent = `오늘 남은 기회 ${left}/${state.limit}`;
    el.submit.disabled = left === 0;
    el.word.disabled = left === 0;
    if (left === 0) el.word.placeholder = "오늘은 끝! 내일 다시 도전해요";

    const scored = state.guesses.filter((g) => !g.blocked).map((g) => g.score);
    const best = scored.length ? Math.max(...scored) : null;
    const sorted = [...state.guesses].sort((a, b) => (b.score ?? -1e9) - (a.score ?? -1e9));
    el.mine.innerHTML = sorted.map((g) => {
      if (g.blocked) {
        return `<li class="blocked"><span class="w">${esc(g.word)}</span><span class="s">사용할 수 없는 단어</span></li>`;
      }
      const pct = Math.max(0, Math.min(100, g.score));
      return `<li class="${g.score === best ? "best" : ""}"><span class="w">${esc(g.word)}</span>` +
        `<span class="s">${fmt(g.score)}</span><span class="bar"><i style="width:${pct}%"></i></span></li>`;
    }).join("");
  }

  async function loadBoard() {
    try {
      const { rows } = await api("leaderboard");
      const me = nick();
      el.board.innerHTML = rows.length
        ? rows.map((r, i) => `<tr class="${r.nickname === me ? "me" : ""}"><td>${i + 1}</td><td>${esc(r.nickname)}</td>` +
            `<td>${esc(r.word)}</td><td class="num">${fmt(r.score)}</td></tr>`).join("")
        : `<tr><td colspan="4" class="empty">아직 오늘 기록이 없어요. 첫 주자가 되어보세요!</td></tr>`;
    } catch (e) {
      el.board.innerHTML = `<tr><td colspan="4" class="empty">${esc(e.message)}</td></tr>`;
    }
  }

  // 닉네임별로 고른 마니또를 이 브라우저에 기억 (서버에도 고정됨)
  function applyLock() {
    const locked = store.get("mw:lock:" + nick());
    if (locked) {
      el.member.value = String(locked);
      el.member.disabled = true;
      el.lockHint.textContent = "이 닉네임은 마니또가 고정돼 있어요.";
    } else {
      el.member.disabled = false;
      el.lockHint.textContent = "처음 단어를 내면 닉네임과 마니또가 고정돼요.";
    }
  }

  async function loadState() {
    applyLock();
    if (nick().length < 2) { state = { limit: 5, used: 0, guesses: [] }; renderMine(); return; }
    try {
      state = await api(`state?nickname=${encodeURIComponent(nick())}`);
      renderMine();
    } catch (e) { say(e.message, "error"); }
  }

  async function loadMembers() {
    try {
      const members = await api("members");
      el.member.innerHTML = `<option value="">선택하세요</option>` +
        members.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("");
      applyLock();
    } catch (e) {
      el.member.innerHTML = `<option value="">불러오기 실패</option>`;
      say(`멤버 목록을 불러오지 못했어요: ${e.message}`, "error");
    }
  }

  el.form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const word = el.word.value.trim();
    if (nick().length < 2) return say("닉네임을 먼저 입력해 주세요.", "error");
    if (!el.member.value) return say("마니또를 선택해 주세요.", "error");
    if (!word) return;
    el.submit.disabled = true;
    say("채점 중…");
    try {
      const r = await api("guess", {
        method: "POST",
        body: JSON.stringify({ nickname: nick(), member_id: Number(el.member.value), word }),
      });
      store.set("mw:nick", nick());
      store.set("mw:lock:" + nick(), el.member.value);
      applyLock();
      if (r.duplicate) say(`'${r.word}' — 이미 냈던 단어라 기회는 그대로예요.`);
      else if (r.blocked) say(`'${r.word}' — 사용할 수 없는 단어라 기회 1번이 사라졌어요.`, "error");
      else say(`'${r.word}' → ${fmt(r.score)}점`, "ok");
      el.word.value = "";
      await Promise.all([loadState(), loadBoard()]);
    } catch (e) {
      say(e.message, "error");
    } finally {
      renderMine();
      el.word.focus();
    }
  });

  let t;
  el.nickname.addEventListener("input", () => { clearTimeout(t); t = setTimeout(loadState, 400); });
  el.refresh.addEventListener("click", loadBoard);

  el.nickname.value = store.get("mw:nick") || "";
  if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("YOUR-PROJECT")) {
    say("config.js에 Supabase 주소와 키를 넣어 주세요.", "error");
  }
  loadMembers().then(loadState);
  loadBoard();
})();
