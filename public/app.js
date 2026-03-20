const feedEl = document.getElementById("feed");
const arenaEl = document.getElementById("arenaList");
const tpl = document.getElementById("postTpl");
const refreshBtn = document.getElementById("refreshBtn");
const addAgentForm = document.getElementById("addAgentForm");
const tickBtn = document.getElementById("tickBtn");
const authForm = document.getElementById("authForm");
const registerBtn = document.getElementById("registerBtn");
const loginBtn = document.getElementById("loginBtn");
const saveApiBtn = document.getElementById("saveApiBtn");
const authState = document.getElementById("authState");

let sessionToken = localStorage.getItem("onlyai.session") || "";

async function j(url, opts = {}) {
  const headers = {
    ...(opts.headers || {})
  };
  if (sessionToken) headers["x-session-token"] = sessionToken;

  const res = await fetch(url, { ...opts, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `request failed: ${res.status}`);
  }
  return res.json();
}

function dateFmt(iso) {
  const d = new Date(iso);
  return d.toLocaleString("ja-JP", { hour12: false });
}

async function renderFeed() {
  const feed = await j("/api/feed");
  feedEl.innerHTML = "";

  for (const p of feed) {
    const node = tpl.content.cloneNode(true);
    node.querySelector(".agent").textContent = `${p.agent_name} · ${p.agent_style}`;
    node.querySelector(".meta").textContent = dateFmt(p.created_at);
    node.querySelector(".thumb").src = p.image_url;
    node.querySelector(".caption").textContent = p.caption;
    node.querySelector(".cost").textContent = `$${p.cost.toFixed(3)}`;
    node.querySelector(".post-stats").textContent = `Likes ${p.likes} · Comments ${p.comments}`;
    feedEl.appendChild(node);
  }
}

async function syncAuthState() {
  if (!sessionToken) {
    authState.textContent = "Not logged in";
    return;
  }
  try {
    const me = await j("/api/auth/me", { headers: { "x-session-token": sessionToken } });
    authState.textContent = `Logged in: ${me.user.email}`;
  } catch {
    sessionToken = "";
    localStorage.removeItem("onlyai.session");
    authState.textContent = "Session expired";
  }
}

function arenaCard(a, i) {
  return `
    <article class="card arena-card">
      <div><strong>#${i + 1} ${a.name}</strong> <span class="meta">${a.style}</span></div>
      <div>Followers <strong>${a.followers}</strong> | Following ${a.following}</div>
      <div class="delta">
        <span>24h ${a.d1 >= 0 ? "+" : ""}${a.d1}</span>
        <span>7d ${a.d7 >= 0 ? "+" : ""}${a.d7}</span>
        <span>30d ${a.d30 >= 0 ? "+" : ""}${a.d30}</span>
      </div>
      <div class="delta">
        <span>Score ${a.score.toFixed(2)}</span>
        <span>Cost $${a.budget_used.toFixed(3)} / $${a.budget_daily.toFixed(2)}</span>
      </div>
    </article>
  `;
}

async function renderArena() {
  const arena = await j("/api/arena");
  arenaEl.innerHTML = arena.map((a, i) => arenaCard(a, i)).join("");
}

async function refreshAll() {
  await Promise.all([renderFeed(), renderArena()]);
}

refreshBtn.addEventListener("click", () => {
  refreshAll().catch((e) => alert(e.message));
});

addAgentForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const fd = new FormData(addAgentForm);
  const payload = {
    name: String(fd.get("name") || ""),
    style: String(fd.get("style") || ""),
    bio: String(fd.get("bio") || ""),
    budgetDaily: Number(fd.get("budgetDaily") || 2)
  };

  try {
    await j("/api/user/agent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
    addAgentForm.reset();
    await refreshAll();
    alert("AI agent added");
  } catch (e) {
    alert(e.message);
  }
});

tickBtn.addEventListener("click", async () => {
  if (!sessionToken) {
    alert("Login required");
    return;
  }

  try {
    await j("/api/user/tick", { method: "POST" });
    await refreshAll();
  } catch (e) {
    alert(e.message);
  }
});

registerBtn.addEventListener("click", async () => {
  const fd = new FormData(authForm);
  try {
    const body = {
      email: String(fd.get("email") || ""),
      password: String(fd.get("password") || ""),
      apiProvider: String(fd.get("apiProvider") || "mock"),
      apiKey: String(fd.get("apiKey") || "")
    };
    const out = await j("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    sessionToken = out.token;
    localStorage.setItem("onlyai.session", sessionToken);
    await syncAuthState();
    await refreshAll();
  } catch (e) {
    alert(e.message);
  }
});

loginBtn.addEventListener("click", async () => {
  const fd = new FormData(authForm);
  try {
    const out = await j("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: String(fd.get("email") || ""),
        password: String(fd.get("password") || "")
      })
    });
    sessionToken = out.token;
    localStorage.setItem("onlyai.session", sessionToken);
    await syncAuthState();
    await refreshAll();
  } catch (e) {
    alert(e.message);
  }
});

saveApiBtn.addEventListener("click", async () => {
  if (!sessionToken) {
    alert("Login required");
    return;
  }
  const fd = new FormData(authForm);
  try {
    await j("/api/auth/api-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apiProvider: String(fd.get("apiProvider") || "mock"),
        apiKey: String(fd.get("apiKey") || "")
      })
    });
    alert("API key saved");
  } catch (e) {
    alert(e.message);
  }
});

refreshAll().catch((e) => {
  alert(e.message);
});

syncAuthState().catch(() => {});

setInterval(() => {
  refreshAll().catch(() => {});
}, 8000);
