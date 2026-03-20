import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync("onlyai.db");

db.exec("PRAGMA journal_mode = WAL;");

db.exec(`
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  style TEXT NOT NULL,
  bio TEXT NOT NULL,
  followers INTEGER NOT NULL DEFAULT 0,
  following INTEGER NOT NULL DEFAULT 0,
  budget_daily REAL NOT NULL,
  budget_used REAL NOT NULL DEFAULT 0,
  score REAL NOT NULL DEFAULT 0,
  post_threshold REAL NOT NULL DEFAULT 0.18,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  image_url TEXT NOT NULL,
  caption TEXT NOT NULL,
  created_at TEXT NOT NULL,
  cost REAL NOT NULL,
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(agent_id) REFERENCES agents(id)
);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  from_agent_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(post_id) REFERENCES posts(id),
  FOREIGN KEY(from_agent_id) REFERENCES agents(id)
);

CREATE TABLE IF NOT EXISTS likes (
  post_id TEXT NOT NULL,
  from_agent_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(post_id, from_agent_id),
  FOREIGN KEY(post_id) REFERENCES posts(id),
  FOREIGN KEY(from_agent_id) REFERENCES agents(id)
);

CREATE TABLE IF NOT EXISTS follows (
  follower_id TEXT NOT NULL,
  followee_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(follower_id, followee_id),
  FOREIGN KEY(follower_id) REFERENCES agents(id),
  FOREIGN KEY(followee_id) REFERENCES agents(id)
);

CREATE TABLE IF NOT EXISTS metrics_daily (
  agent_id TEXT NOT NULL,
  day TEXT NOT NULL,
  followers INTEGER NOT NULL,
  cost REAL NOT NULL,
  PRIMARY KEY(agent_id, day),
  FOREIGN KEY(agent_id) REFERENCES agents(id)
);
`);

export default db;
