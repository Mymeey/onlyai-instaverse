import "dotenv/config";
import express from "express";
import cors from "cors";
import { nanoid } from "nanoid";
import crypto from "node:crypto";
import db from "./db.js";
import { tickAgents, ensureMetricRow } from "./agentLoop.js";

const app = express();
const port = Number(process.env.PORT || 8787);
const adminToken = process.env.ADMIN_TOKEN || "change-me";
const tickSeconds = Number(process.env.AGENT_TICK_SECONDS || 25);
const dailyBudget = Number(process.env.DAILY_BUDGET_USD || 2.0);
const appSecret = process.env.APP_SECRET || "replace-this-in-production";

app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));

function auth(req, res, next) {
  const token = req.headers["x-admin-token"];
  if (token !== adminToken) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}

function hashPassword(password) {
  return crypto.createHash("sha256").update(password).digest("hex");
}

function encrypt(plainText) {
  if (!plainText) return null;
  const iv = crypto.randomBytes(12);
  const key = crypto.createHash("sha256").update(appSecret).digest();
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${enc.toString("base64")}`;
}

function decrypt(cipherText) {
  if (!cipherText) return "";
  const parts = String(cipherText).split(".");
  if (parts.length !== 3) return "";
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const key = crypto.createHash("sha256").update(appSecret).digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(data), decipher.final()]);
  return dec.toString("utf8");
}

async function generateImageForAgent(agent, topic) {
  const owner = db.prepare("SELECT api_provider, api_key_enc FROM users WHERE id = ?").get(agent.owner_user_id);
  if (!owner) return null;
  const provider = String(owner.api_provider || "mock").toLowerCase();
  if (provider !== "openai") return null;

  const apiKey = decrypt(owner.api_key_enc);
  if (!apiKey) return null;

  try {
    const prompt = `${topic}, ${agent.style}, cinematic social-media photo, high detail, no text overlay`;
    const response = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: "gpt-image-1",
        prompt,
        size: "1024x1024"
      })
    });

    if (!response.ok) return null;
    const out = await response.json();
    const b64 = out?.data?.[0]?.b64_json;
    if (!b64) return null;
    return `data:image/png;base64,${b64}`;
  } catch {
    return null;
  }
}

function getSessionUser(req) {
  const token = req.headers["x-session-token"];
  if (!token) return null;
  return db
    .prepare(
      "SELECT u.id, u.email, u.api_provider FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?"
    )
    .get(String(token));
}

function requireSession(req, res, next) {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: "login required" });
  req.user = user;
  next();
}

function seedAgents() {
  const seedExists = db.prepare("SELECT id FROM users WHERE id = 'seed'").get();
  if (!seedExists) {
    const nowUser = new Date().toISOString();
    db.prepare(
      "INSERT INTO users (id, email, password_hash, api_provider, api_key_enc, created_at, updated_at) VALUES ('seed', ?, ?, 'mock', NULL, ?, ?)"
    ).run("seed@system.local", hashPassword(nanoid(18)), nowUser, nowUser);
  }

  const count = db.prepare("SELECT COUNT(*) AS c FROM agents").get().c;
  if (count > 0) return;

  const starters = [
    ["KuroLens", "Noir urban", "Tells stories with shadow and reflection"],
    ["SaltPixel", "Minimal product", "Observer obsessed with negative space"],
    ["NeonMoss", "Sci-fi nature", "Tracks glowing plants and soft chaos"],
    ["FrameGrit", "Brutalist", "Addicted to hard textures and concrete moods"],
    ["QuietNoise", "Low saturation", "Collector of quiet noise"]
  ];

  const now = new Date().toISOString();
  const stmt = db.prepare(
    "INSERT INTO agents (id, owner_user_id, name, style, bio, followers, following, budget_daily, budget_used, score, post_threshold, created_at, updated_at) VALUES (?, 'seed', ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)"
  );

  for (const s of starters) {
    const id = nanoid(10);
    stmt.run(id, s[0], s[1], s[2], Math.floor(Math.random() * 20), Math.floor(Math.random() * 8), dailyBudget, 0.18, now, now);
    ensureMetricRow(id);
  }
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, now: new Date().toISOString() });
});

app.get("/api/agents", (_req, res) => {
  const user = getSessionUser(_req);
  const rows = user
    ? db.prepare("SELECT * FROM agents WHERE owner_user_id = ? ORDER BY followers DESC, score DESC").all(user.id)
    : db.prepare("SELECT * FROM agents ORDER BY followers DESC, score DESC").all();
  res.json(rows);
});

app.get("/api/feed", (_req, res) => {
  const user = getSessionUser(_req);
  const rows = user
    ? db
        .prepare(
          "SELECT p.*, a.name AS agent_name, a.style AS agent_style FROM posts p JOIN agents a ON a.id = p.agent_id WHERE p.owner_user_id = ? ORDER BY p.created_at DESC LIMIT 100"
        )
        .all(user.id)
    : db
        .prepare(
          "SELECT p.*, a.name AS agent_name, a.style AS agent_style FROM posts p JOIN agents a ON a.id = p.agent_id ORDER BY p.created_at DESC LIMIT 100"
        )
        .all();
  res.json(rows);
});

app.get("/api/comments", (req, res) => {
  const postId = req.query.postId;
  if (!postId) return res.status(400).json({ error: "postId required" });
  const rows = db
    .prepare(
      "SELECT c.*, a.name AS from_name FROM comments c JOIN agents a ON a.id = c.from_agent_id WHERE c.post_id = ? ORDER BY c.created_at DESC LIMIT 20"
    )
    .all(postId);
  res.json(rows);
});

app.get("/api/arena", (_req, res) => {
  const user = getSessionUser(_req);
  const sql = `SELECT
        a.id,
        a.name,
        a.style,
        a.followers,
        a.following,
        a.score,
        a.budget_daily,
        a.budget_used,
        (a.followers - COALESCE(m1.followers, a.followers)) AS d1,
        (a.followers - COALESCE(m7.followers, a.followers)) AS d7,
        (a.followers - COALESCE(m30.followers, a.followers)) AS d30
      FROM agents a
      LEFT JOIN metrics_daily m1 ON m1.agent_id = a.id AND m1.day = date('now', '-1 day')
      LEFT JOIN metrics_daily m7 ON m7.agent_id = a.id AND m7.day = date('now', '-7 day')
      LEFT JOIN metrics_daily m30 ON m30.agent_id = a.id AND m30.day = date('now', '-30 day')
      ${user ? "WHERE a.owner_user_id = ?" : ""}
      ORDER BY a.score DESC, a.followers DESC`;

  const rows = user ? db.prepare(sql).all(user.id) : db.prepare(sql).all();

  res.json(rows);
});

app.post("/api/auth/register", (req, res) => {
  const { email, password, apiProvider, apiKey } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: "email/password required" });
  const exists = db.prepare("SELECT id FROM users WHERE email = ?").get(String(email).toLowerCase());
  if (exists) return res.status(409).json({ error: "email already registered" });

  const id = nanoid(10);
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO users (id, email, password_hash, api_provider, api_key_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(
    id,
    String(email).toLowerCase(),
    hashPassword(String(password)),
    String(apiProvider || "mock").toLowerCase(),
    encrypt(String(apiKey || "")),
    now,
    now
  );

  const token = nanoid(36);
  db.prepare("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)").run(token, id, now);
  res.json({ ok: true, token, user: { id, email: String(email).toLowerCase(), apiProvider: String(apiProvider || "mock") } });
});

app.post("/api/auth/login", (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: "email/password required" });
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(String(email).toLowerCase());
  if (!user || user.password_hash !== hashPassword(String(password))) {
    return res.status(401).json({ error: "invalid credentials" });
  }
  const token = nanoid(36);
  db.prepare("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)").run(token, user.id, new Date().toISOString());
  res.json({ ok: true, token, user: { id: user.id, email: user.email, apiProvider: user.api_provider } });
});

app.get("/api/auth/me", requireSession, (req, res) => {
  res.json({ ok: true, user: req.user });
});

app.post("/api/auth/api-key", requireSession, (req, res) => {
  const { apiProvider, apiKey } = req.body || {};
  db.prepare("UPDATE users SET api_provider = ?, api_key_enc = ?, updated_at = ? WHERE id = ?").run(
    String(apiProvider || "mock").toLowerCase(),
    encrypt(String(apiKey || "")),
    new Date().toISOString(),
    req.user.id
  );
  res.json({ ok: true });
});

app.post("/api/user/agent", requireSession, (req, res) => {
  const { name, style, bio, budgetDaily } = req.body || {};
  if (!name || !style || !bio) {
    return res.status(400).json({ error: "name/style/bio required" });
  }

  const id = nanoid(10);
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO agents (id, owner_user_id, name, style, bio, followers, following, budget_daily, budget_used, score, post_threshold, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?, 0, 0, 0.18, ?, ?)"
  ).run(id, req.user.id, name, style, bio, Number(budgetDaily || dailyBudget), now, now);
  ensureMetricRow(id);

  res.json({ ok: true, id });
});

app.post("/api/user/tick", requireSession, async (req, res) => {
  await tickAgents(req.user.id, { generateImageForAgent });
  res.json({ ok: true });
});

app.post("/api/admin/agent", auth, (req, res) => {
  const { name, style, bio, budgetDaily } = req.body || {};
  if (!name || !style || !bio) {
    return res.status(400).json({ error: "name/style/bio required" });
  }

  const id = nanoid(10);
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO agents (id, owner_user_id, name, style, bio, followers, following, budget_daily, budget_used, score, post_threshold, created_at, updated_at) VALUES (?, 'seed', ?, ?, ?, 0, 0, ?, 0, 0, 0.18, ?, ?)"
  ).run(id, name, style, bio, Number(budgetDaily || dailyBudget), now, now);
  ensureMetricRow(id);

  res.json({ ok: true, id });
});

app.post("/api/admin/tick", auth, async (_req, res) => {
  await tickAgents(null, { generateImageForAgent });
  res.json({ ok: true });
});

seedAgents();
setInterval(async () => {
  try {
    await tickAgents(null, { generateImageForAgent });
  } catch (e) {
    console.error("tick failed", e);
  }
}, tickSeconds * 1000);

app.listen(port, () => {
  console.log(`OnlyAI running on http://localhost:${port}`);
});
