(() => {
  const cfg = window.MANITTO_CONFIG || {};
  const API = `${(cfg.SUPABASE_URL || "").replace(/\/$/, "")}/functions/v1/api`;
  const HEADERS = cfg.SUPABASE_ANON_KEY ? { apikey: cfg.SUPABASE_ANON_KEY } : {};

  const $ = (id) => document.getElementById(id);
  const el = {
    player: $("player"), form: $("guessForm"), word: $("word"), submit: $("submit"),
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
      headers: { ...HEADERS, ...(opts.body ? { "Content-Type": "application/json" } : {}) },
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

  const pid = () => el.player.value;
  const myName = () => el.player.selectedOptions[0]?.textContent || "";
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (x) => (x == null ? "-" : Number(x).toFixed(2));

  function renderMine() {
    const left = Math.max(0, state.limit - state.used);
    el.remaining.textContent = `오늘 남은 기회 ${left}/${state.limit}`;
    const off = left === 0 || !pid();
    el.submit.disabled = off;
    el.word.disabled = off;
    el.word.placeholder = !pid() ? "먼저 내 이름을 골라주세요"
      : left === 0 ? "오늘은 끝! 내일 다시 도전해요" : "내 마니또를 떠올리게 하는 단어";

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
      const me = myName();
      el.board.innerHTML = rows.length
        ? rows.map((r, i) => `<tr class="${r.name === me ? "me" : ""}"><td>${i + 1}</td><td>${esc(r.name)}</td>` +
            `<td class="num">${fmt(r.score)}</td></tr>`).join("")
        : `<tr><td colspan="3" class="empty">아직 오늘 기록이 없어요. 첫 주자가 되어보세요!</td></tr>`;
    } catch (e) {
      el.board.innerHTML = `<tr><td colspan="3" class="empty">${esc(e.message)}</td></tr>`;
    }
  }

  async function loadState() {
    say("");
    if (!pid()) { state = { limit: 5, used: 0, guesses: [] }; renderMine(); return; }
    try {
      state = await api(`state?player_id=${encodeURIComponent(pid())}`);
      renderMine();
    } catch (e) { say(e.message, "error"); }
  }

  async function loadMembers() {
    try {
      const members = await api("members");
      el.player.innerHTML = `<option value="">이름을 선택하세요</option>` +
        members.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("");
      const saved = store.get("mw:player");
      if (saved && members.some((m) => String(m.id) === String(saved))) el.player.value = String(saved);
    } catch (e) {
      el.player.innerHTML = `<option value="">불러오기 실패</option>`;
      say(`멤버 목록을 불러오지 못했어요: ${e.message}`, "error");
    }
  }

  el.form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const word = el.word.value.trim();
    if (!pid()) return say("내 이름을 먼저 골라 주세요.", "error");
    if (!word) return;
    el.submit.disabled = true;
    say("채점 중…");
    try {
      const r = await api("guess", {
        method: "POST",
        body: JSON.stringify({ player_id: Number(pid()), word }),
      });
      if (r.duplicate) say(`'${r.word}' — 이미 냈던 단어라 기회는 그대로예요.`);
      else if (r.blocked) say(`'${r.word}' — 사용할 수 없는 단어라 기회 1번이 사라졌어요.`, "error");
      else say(`'${r.word}' → ${fmt(r.score)}점`, "ok");
      el.word.value = "";
      const msg = el.message.textContent, cls = el.message.className;
      await Promise.all([loadState(), loadBoard()]);
      say(msg, cls);
    } catch (e) {
      say(e.message, "error");
    } finally {
      renderMine();
      el.word.focus();
    }
  });

  el.player.addEventListener("change", () => {
    store.set("mw:player", pid());
    loadState();
    loadBoard();
  });
  el.refresh.addEventListener("click", loadBoard);

  if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("YOUR-PROJECT")) {
    say("config.js에 Supabase 주소와 키를 넣어 주세요.", "error");
  }
  renderMine();
  loadMembers().then(loadState);
  loadBoard();
})();
