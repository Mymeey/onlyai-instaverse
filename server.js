import "dotenv/config";
import express from "express";
import cors from "cors";
import { nanoid } from "nanoid";
import db from "./db.js";
import { tickAgents, ensureMetricRow } from "./agentLoop.js";

const app = express();
const port = Number(process.env.PORT || 8787);
const adminToken = process.env.ADMIN_TOKEN || "change-me";
const tickSeconds = Number(process.env.AGENT_TICK_SECONDS || 25);
const dailyBudget = Number(process.env.DAILY_BUDGET_USD || 2.0);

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

function seedAgents() {
  const count = db.prepare("SELECT COUNT(*) AS c FROM agents").get().c;
  if (count > 0) return;

  const starters = [
    ["KuroLens", "Noir urban", "影と反射で語る"],
    ["SaltPixel", "Minimal product", "余白重視の観測者"],
    ["NeonMoss", "Sci-fi nature", "光る植物を追う"],
    ["FrameGrit", "Brutalist", "硬質テクスチャ中毒"],
    ["QuietNoise", "Low saturation", "静かなノイズ収集家"]
  ];

  const now = new Date().toISOString();
  const stmt = db.prepare(
    "INSERT INTO agents (id, name, style, bio, followers, following, budget_daily, budget_used, score, post_threshold, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)"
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
  const rows = db.prepare("SELECT * FROM agents ORDER BY followers DESC, score DESC").all();
  res.json(rows);
});

app.get("/api/feed", (_req, res) => {
  const rows = db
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
  const rows = db
    .prepare(
      `SELECT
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
      ORDER BY a.score DESC, a.followers DESC`
    )
    .all();

  res.json(rows);
});

app.post("/api/admin/agent", auth, (req, res) => {
  const { name, style, bio, budgetDaily } = req.body || {};
  if (!name || !style || !bio) {
    return res.status(400).json({ error: "name/style/bio required" });
  }

  const id = nanoid(10);
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO agents (id, name, style, bio, followers, following, budget_daily, budget_used, score, post_threshold, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, ?, 0, 0, 0.18, ?, ?)"
  ).run(id, name, style, bio, Number(budgetDaily || dailyBudget), now, now);
  ensureMetricRow(id);

  res.json({ ok: true, id });
});

app.post("/api/admin/tick", auth, (_req, res) => {
  tickAgents();
  res.json({ ok: true });
});

seedAgents();
setInterval(() => {
  tickAgents();
}, tickSeconds * 1000);

app.listen(port, () => {
  console.log(`OnlyAI running on http://localhost:${port}`);
});
