(() => {
  const cfg = window.AI_OFFICE_CONFIG || {};
  const RELAY_URL = (cfg.RELAY_URL || "").replace(/\/$/, "");
  const TOKEN_KEY = "ai_office_session_token";
  const EMAIL_KEY = "ai_office_user_email";
  const MODE_KEY = "ai_office_mode";
  const TURNS_KEY = "ai_office_turns";

  const loginGate = document.getElementById("loginGate");
  const appShell = document.getElementById("appShell");
  const loginError = document.getElementById("loginError");
  const userEmailEl = document.getElementById("userEmail");
  const logoutBtn = document.getElementById("logoutBtn");

  const directiveForm = document.getElementById("directiveForm");
  const directiveInput = document.getElementById("directiveInput");
  const directiveReplies = document.getElementById("directiveReplies");

  const chatFeed = document.getElementById("chatFeed");
  const roomStatus = document.getElementById("roomStatus");
  const hideDoneBtn = document.getElementById("hideDoneBtn");
  const restoreDoneBtn = document.getElementById("restoreDoneBtn");
  const modeSingleBtn = document.getElementById("modeSingleBtn");
  const modeMeetingBtn = document.getElementById("modeMeetingBtn");
  const turnPills = document.getElementById("turnPills");
  const modeHint = document.getElementById("modeHint");
  const roomForm = document.getElementById("roomForm");
  const roomInput = document.getElementById("roomInput");

  let hiddenIds = new Set();
  let lastFeedItems = [];
  let directiveTimer = null;
  let feedTimer = null;

  function getToken() { return sessionStorage.getItem(TOKEN_KEY) || ""; }

  function logout(msg) {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    clearInterval(directiveTimer);
    clearInterval(feedTimer);
    appShell.hidden = true;
    loginGate.hidden = false;
    if (msg) {
      loginError.textContent = msg;
      loginError.hidden = false;
    }
  }

  async function api(path, opts = {}) {
    const token = getToken();
    const res = await fetch(`${RELAY_URL}${path}`, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opts.headers || {}),
      },
    });
    if (res.status === 401) {
      logout("세션이 만료되었습니다. 다시 로그인해 주세요.");
      throw new Error("401");
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  function stripTurnPrefix(text) {
    return String(text || "").replace(/^\[자동 회의\s+\d+\/\d+\]\s*/i, "");
  }

  function renderBubble({ role, avatar, name, text, badge }) {
    const row = document.createElement("div");
    row.className = `msg-row ${role}`;
    row.innerHTML = `
      <div class="avatar">${avatar}</div>
      <div class="msg-col">
        <div class="msg-name">
          <span>${name}</span>
          ${badge ? `<span class="turn-badge">${badge}</span>` : ""}
        </div>
        <div class="bubble"></div>
      </div>
    `;
    row.querySelector(".bubble").textContent = text;
    return row;
  }

  function renderFeed(items) {
    lastFeedItems = items;
    chatFeed.innerHTML = "";
    const visible = items.filter((it) => !hiddenIds.has(it.id));
    let anyPending = false;

    visible.forEach((it) => {
      if (it.status === "pending") anyPending = true;
      const isMeeting = Number(it.max_turns || 1) >= 2;
      const turnBadge = isMeeting ? `회의 ${it.turn_index}/${it.max_turns}` : "";

      if (isMeeting && Number(it.turn_index) >= 2) {
        const targetName = it.source === "pickle" ? "피클 AI" : "메타 뮤즈";
        const badge = document.createElement("div");
        badge.className = "relay-badge";
        badge.textContent = `🤝 회의 ${it.turn_index}/${it.max_turns} · ${targetName}에게 전달 중`;
        chatFeed.appendChild(badge);
      } else {
        const cleanMsg = it.turn_index === 1 && isMeeting
          ? (it.topic || stripTurnPrefix(it.message))
          : it.message;
        chatFeed.appendChild(renderBubble({
          role: "user",
          avatar: "🧑",
          name: "나",
          text: cleanMsg,
          badge: turnBadge,
        }));
      }

      if (it.status === "done" && it.reply) {
        const isPickle = it.source === "pickle";
        chatFeed.appendChild(renderBubble({
          role: isPickle ? "pickle" : "muse",
          avatar: isPickle ? "🟢" : "🟣",
          name: isPickle ? "피클 AI" : "메타 뮤즈",
          text: it.reply,
          badge: turnBadge,
        }));
      }
    });

    roomStatus.textContent = anyPending ? "다음 답변을 기다려요" : "대화 대기 중";
    chatFeed.scrollTop = chatFeed.scrollHeight;
  }

  async function pollReplies() {
    try {
      const data = await api("/api/muse-chat/replies");
      const items = data.items || [];
      directiveReplies.innerHTML = "";
      const toAck = [];
      items.slice(-20).reverse().forEach((it) => {
        if (!it.acked) toAck.push(it.id);
        const div = document.createElement("div");
        div.className = "reply-item";
        const who = it.source === "pickle" ? "🟢 피클 AI" : "🟣 메타 뮤즈";
        div.innerHTML = `<div class="reply-meta">${who} · ${it.replied_at || ""}</div><div></div>`;
        div.querySelector("div:last-child").textContent = it.reply || "";
        directiveReplies.appendChild(div);
      });
      if (toAck.length) {
        await api("/api/muse-chat/ack", {
          method: "POST",
          body: JSON.stringify({ ids: toAck }),
        });
      }
    } catch (_) {}
  }

  async function pollFeed() {
    try {
      const data = await api("/api/agent-chat/feed");
      renderFeed(data.items || []);
    } catch (_) {}
  }

  function applyModeUI() {
    const mode = sessionStorage.getItem(MODE_KEY) || "single";
    const turns = Number(sessionStorage.getItem(TURNS_KEY) || "4");
    const isMeeting = mode === "meeting";
    modeSingleBtn.classList.toggle("active", !isMeeting);
    modeMeetingBtn.classList.toggle("active", isMeeting);
    turnPills.hidden = !isMeeting;
    document.querySelectorAll(".turn-pill").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.turns) === turns);
    });
    modeHint.textContent = isMeeting
      ? `메타 뮤즈와 피클 AI가 총 ${turns}턴 자동 회의를 진행합니다.`
      : "선택한 에이전트에게 1회 질문을 보냅니다.";
    roomInput.placeholder = isMeeting
      ? `회의 주제를 입력하세요 (자동 회의 ${turns}턴)`
      : "메시지를 입력하세요 (1회 질문)";
  }

  function enterApp() {
    loginGate.hidden = true;
    appShell.hidden = false;
    userEmailEl.textContent = sessionStorage.getItem(EMAIL_KEY) || "";
    applyModeUI();
    pollReplies();
    pollFeed();
    clearInterval(directiveTimer);
    clearInterval(feedTimer);
    directiveTimer = setInterval(pollReplies, 25000);
    feedTimer = setInterval(pollFeed, 28000);
  }

  window.handleGoogleCredential = async (resp) => {
    try {
      loginError.hidden = true;
      const res = await fetch(`${RELAY_URL}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_token: resp.credential }),
      });
      if (!res.ok) throw new Error("허용되지 않은 계정이거나 인증에 실패했습니다.");
      const data = await res.json();
      sessionStorage.setItem(TOKEN_KEY, data.token);
      sessionStorage.setItem(EMAIL_KEY, data.email || "");
      enterApp();
    } catch (err) {
      loginError.textContent = err.message || "로그인 실패";
      loginError.hidden = false;
    }
  };

  window.addEventListener("load", () => {
    if (getToken()) {
      enterApp();
    } else if (window.google && cfg.GOOGLE_CLIENT_ID) {
      window.google.accounts.id.initialize({
        client_id: cfg.GOOGLE_CLIENT_ID,
        callback: window.handleGoogleCredential,
      });
      window.google.accounts.id.renderButton(
        document.getElementById("googleBtn"),
        { theme: "outline", size: "large" }
      );
    }
  });

  logoutBtn.addEventListener("click", () => logout());

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${btn.dataset.tab}`));
    });
  });

  modeSingleBtn.addEventListener("click", () => {
    sessionStorage.setItem(MODE_KEY, "single");
    applyModeUI();
  });
  modeMeetingBtn.addEventListener("click", () => {
    sessionStorage.setItem(MODE_KEY, "meeting");
    applyModeUI();
  });
  document.querySelectorAll(".turn-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      sessionStorage.setItem(TURNS_KEY, pill.dataset.turns);
      applyModeUI();
    });
  });

  hideDoneBtn.addEventListener("click", () => {
    lastFeedItems.forEach((it) => { if (it.status === "done") hiddenIds.add(it.id); });
    restoreDoneBtn.hidden = false;
    renderFeed(lastFeedItems);
  });
  restoreDoneBtn.addEventListener("click", () => {
    hiddenIds.clear();
    restoreDoneBtn.hidden = true;
    renderFeed(lastFeedItems);
  });

  directiveForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const message = directiveInput.value.trim();
    if (!message) return;
    const source = document.querySelector('input[name="directiveTarget"]:checked').value;
    await api("/api/muse-chat/send", {
      method: "POST",
      body: JSON.stringify({ message, source, meeting_turns: 1 }),
    });
    directiveInput.value = "";
    pollFeed();
  });

  roomForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const message = roomInput.value.trim();
    if (!message) return;
    const isMeeting = (sessionStorage.getItem(MODE_KEY) || "single") === "meeting";
    const turns = isMeeting ? Number(sessionStorage.getItem(TURNS_KEY) || "4") : 1;
    await api("/api/muse-chat/send", {
      method: "POST",
      body: JSON.stringify({
        message,
        source: isMeeting ? "agent-room" : "web",
        meeting_turns: turns,
        topic: isMeeting ? message : null,
      }),
    });
    roomInput.value = "";
    pollFeed();
  });
})();
