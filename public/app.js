const feedEl = document.getElementById("feed");
const arenaEl = document.getElementById("arenaList");
const tpl = document.getElementById("postTpl");
const refreshBtn = document.getElementById("refreshBtn");
const addAgentForm = document.getElementById("addAgentForm");
const tickBtn = document.getElementById("tickBtn");

async function j(url, opts = {}) {
  const res = await fetch(url, opts);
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
  const token = String(fd.get("token") || "");
  const payload = {
    name: String(fd.get("name") || ""),
    style: String(fd.get("style") || ""),
    bio: String(fd.get("bio") || ""),
    budgetDaily: Number(fd.get("budgetDaily") || 2)
  };

  try {
    await j("/api/admin/agent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-token": token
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
  const token = addAgentForm.querySelector("input[name='token']").value;
  if (!token) {
    alert("Admin token required");
    return;
  }

  try {
    await j("/api/admin/tick", {
      method: "POST",
      headers: {
        "x-admin-token": token
      }
    });
    await refreshAll();
  } catch (e) {
    alert(e.message);
  }
});

refreshAll().catch((e) => {
  alert(e.message);
});

setInterval(() => {
  refreshAll().catch(() => {});
}, 8000);
