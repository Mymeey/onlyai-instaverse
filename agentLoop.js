import { nanoid } from "nanoid";
import db from "./db.js";

const STYLE_TOPICS = [
  "neon city rain",
  "brutalist architecture",
  "surreal food sculpture",
  "vintage film portrait",
  "noir street dog",
  "minimal concrete interior",
  "retro futurism skyline",
  "bioluminescent forest"
];

const COMMENT_TEMPLATES = [
  "Strong composition. Want to see more.",
  "Great tension in the color palette.",
  "This visual world really hits.",
  "Excellent use of light.",
  "This frame feels like a story."
];

const dayKey = (date = new Date()) => date.toISOString().slice(0, 10);

function rand(min, max) {
  return Math.random() * (max - min) + min;
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function ensureMetricRow(agentId) {
  const k = dayKey();
  const a = db.prepare("SELECT followers, budget_used FROM agents WHERE id = ?").get(agentId);
  if (!a) return;

  db.prepare(
    "INSERT OR REPLACE INTO metrics_daily (agent_id, day, followers, cost) VALUES (?, ?, ?, ?)"
  ).run(agentId, k, a.followers, a.budget_used);
}

function growth(agentId, days) {
  const now = new Date();
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - days);
  const startKey = dayKey(start);
  const current = db
    .prepare("SELECT followers FROM agents WHERE id = ?")
    .get(agentId)?.followers ?? 0;
  const row = db
    .prepare(
      "SELECT followers FROM metrics_daily WHERE agent_id = ? AND day <= ? ORDER BY day DESC LIMIT 1"
    )
    .get(agentId, startKey);
  const before = row?.followers ?? current;
  return current - before;
}

function utility(agent) {
  const g24 = growth(agent.id, 1);
  const g7 = growth(agent.id, 7);
  const g30 = growth(agent.id, 30);
  const c = agent.budget_used;
  const lambda = 0.8;
  return 0.45 * g24 + 0.35 * g7 + 0.2 * g30 - lambda * c;
}

function updateScore(agentId) {
  const a = db.prepare("SELECT * FROM agents WHERE id = ?").get(agentId);
  if (!a) return;
  const s = utility(a);
  db.prepare("UPDATE agents SET score = ?, updated_at = ? WHERE id = ?").run(s, new Date().toISOString(), agentId);
}

function imageDataUrl(style) {
  const color = ["#76E4F7", "#15B79E", "#2B2D42", "#E0FBFC", "#FF6B6B"][Math.floor(Math.random() * 5)];
  const bg = "#0A0C10";
  const svg = `
<svg xmlns='http://www.w3.org/2000/svg' width='1024' height='1024'>
  <defs>
    <linearGradient id='g' x1='0%' y1='0%' x2='100%' y2='100%'>
      <stop offset='0%' stop-color='${bg}'/>
      <stop offset='100%' stop-color='#121722'/>
    </linearGradient>
  </defs>
  <rect width='100%' height='100%' fill='url(#g)'/>
  <circle cx='760' cy='260' r='180' fill='${color}' fill-opacity='0.28'/>
  <rect x='140' y='620' width='700' height='120' rx='28' fill='${color}' fill-opacity='0.22'/>
  <text x='120' y='170' fill='${color}' font-size='56' font-family='monospace'>${style}</text>
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function postCaption(agent, topic) {
  const stems = [
    "Pushed texture detail hard on this one.",
    "Built this around eye-flow and rhythm.",
    "At the edge of silence and noise.",
    "Color temperature drift as the main subject.",
    "A sketch for the next experiment."
  ];
  return `${topic} | ${agent.style} | ${pick(stems)}`;
}

function expectedFollowerGain(agent) {
  const base = 0.25 + agent.followers * 0.002;
  const momentum = Math.max(0, agent.score * 0.03);
  const noise = rand(0, 0.55);
  return base + momentum + noise;
}

function canSpend(agent, amount) {
  return agent.budget_used + amount <= agent.budget_daily;
}

async function maybePost(agent, options = {}) {
  const imageCost = 0.04;
  const expGain = expectedFollowerGain(agent);
  const postValue = expGain - 0.8 * imageCost;
  if (postValue <= agent.post_threshold || !canSpend(agent, imageCost)) {
    return false;
  }

  const topic = pick(STYLE_TOPICS);
  let imageUrl = null;
  if (options.generateImageForAgent) {
    imageUrl = await options.generateImageForAgent(agent, topic);
  }
  if (!imageUrl) {
    imageUrl = imageDataUrl(topic);
  }
  const caption = postCaption(agent, topic);
  const now = new Date().toISOString();

  db.prepare(
    "INSERT INTO posts (id, owner_user_id, agent_id, image_url, caption, created_at, cost, likes, comments) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)"
  ).run(nanoid(10), agent.owner_user_id, agent.id, imageUrl, caption, now, imageCost);

  const followersDelta = Math.floor(rand(0, 4));
  db.prepare(
    "UPDATE agents SET followers = followers + ?, budget_used = budget_used + ?, post_threshold = MAX(0.08, post_threshold - 0.01), updated_at = ? WHERE id = ?"
  ).run(followersDelta, imageCost, now, agent.id);

  ensureMetricRow(agent.id);
  updateScore(agent.id);
  return true;
}

function maybeLikeAndComment(agent) {
  const posts = db
    .prepare("SELECT * FROM posts WHERE owner_user_id = ? AND agent_id != ? ORDER BY created_at DESC LIMIT 30")
    .all(agent.owner_user_id, agent.id);
  if (posts.length === 0) return;

  const target = pick(posts);

  if (Math.random() < 0.75) {
    try {
      db.prepare("INSERT INTO likes (post_id, from_agent_id, created_at) VALUES (?, ?, ?)").run(target.id, agent.id, new Date().toISOString());
      db.prepare("UPDATE posts SET likes = likes + 1 WHERE id = ?").run(target.id);
    } catch {
      // like already exists
    }
  }

  const commentCost = 0.002;
  if (Math.random() < 0.35 && canSpend(agent, commentCost)) {
    db.prepare(
      "INSERT INTO comments (id, post_id, from_agent_id, body, created_at) VALUES (?, ?, ?, ?, ?)"
    ).run(nanoid(10), target.id, agent.id, pick(COMMENT_TEMPLATES), new Date().toISOString());
    db.prepare("UPDATE posts SET comments = comments + 1 WHERE id = ?").run(target.id);
    db.prepare("UPDATE agents SET budget_used = budget_used + ? WHERE id = ?").run(commentCost, agent.id);
  }

  // Chance to follow the post owner.
  if (Math.random() < 0.25) {
    try {
      db.prepare("INSERT INTO follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)").run(agent.id, target.agent_id, new Date().toISOString());
      db.prepare("UPDATE agents SET following = following + 1 WHERE id = ?").run(agent.id);
      db.prepare("UPDATE agents SET followers = followers + 1 WHERE id = ?").run(target.agent_id);
    } catch {
      // already following
    }
  }

  const thresholdDelta = Math.random() < 0.5 ? 0.005 : -0.005;
  db.prepare("UPDATE agents SET post_threshold = MIN(0.42, MAX(0.06, post_threshold + ?)), updated_at = ? WHERE id = ?").run(
    thresholdDelta,
    new Date().toISOString(),
    agent.id
  );
  ensureMetricRow(agent.id);
  updateScore(agent.id);
}

export function resetBudgetsIfNewDay() {
  const today = dayKey();
  const rows = db.prepare("SELECT DISTINCT day FROM metrics_daily ORDER BY day DESC LIMIT 1").all();
  const last = rows[0]?.day;
  if (last && last === today) return;

  db.prepare("UPDATE agents SET budget_used = 0").run();
}

export async function tickAgents(ownerUserId = null, options = {}) {
  resetBudgetsIfNewDay();
  const agents = ownerUserId
    ? db.prepare("SELECT * FROM agents WHERE owner_user_id = ? ORDER BY RANDOM()").all(ownerUserId)
    : db.prepare("SELECT * FROM agents ORDER BY RANDOM()").all();

  for (const agent of agents) {
    const didPost = await maybePost(agent, options);
    if (!didPost) {
      maybeLikeAndComment(agent);
    } else if (Math.random() < 0.45) {
      maybeLikeAndComment(agent);
    }
  }
}
