// Uses the SQLite built into Node (node:sqlite), so nothing needs compiling on any OS.
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const crypto = require('crypto');

const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, '..', 'trustcart.sqlite'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

// Small transaction helper: db.transaction(fn) returns a function that runs fn atomically.
db.transaction = (fn) => (...args) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn(...args);
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw e;
  }
};

// All money is stored as integer cents.
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('requester','manager')),
  pw TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rules(
  id INTEGER PRIMARY KEY CHECK(id=1),
  total INTEGER NOT NULL,
  base INTEGER NOT NULL,
  auto_limit INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS searches(
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  item TEXT NOT NULL,
  qty INTEGER NOT NULL,
  max_cents INTEGER NOT NULL,
  category TEXT NOT NULL,
  offers TEXT NOT NULL,
  rec INTEGER NOT NULL,
  flagged INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS requests(
  id TEXT PRIMARY KEY,
  requester_id INTEGER NOT NULL REFERENCES users(id),
  item TEXT NOT NULL,
  qty INTEGER NOT NULL,
  category TEXT NOT NULL,
  max_cents INTEGER NOT NULL,
  seller TEXT NOT NULL,
  listing_text TEXT,
  total_cents INTEGER NOT NULL,
  risk_score INTEGER NOT NULL,
  risk_label TEXT NOT NULL,
  risk_reasons TEXT NOT NULL,
  override INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','paid')),
  decided_by TEXT,
  decided_at INTEGER,
  paypal_order_id TEXT,
  paypal_capture_id TEXT,
  payer_email TEXT,
  payer_name TEXT,
  paid_at INTEGER,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY,
  request_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  actor TEXT NOT NULL,
  event TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS webhook_events(
  id TEXT PRIMARY KEY,
  type TEXT,
  received INTEGER NOT NULL
);
`);

function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return salt.toString('hex') + ':' + h.toString('hex');
}
function checkPw(pw, stored) {
  const [s, h] = String(stored).split(':');
  if (!s || !h) return false;
  const x = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  const y = Buffer.from(h, 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function upsertUser(email, name, role, password) {
  if (!email || !password) throw new Error('Email and password are required');
  if (password.length < 8) throw new Error('Password must be at least 8 characters');
  email = email.trim().toLowerCase();
  const ex = db.prepare('SELECT id FROM users WHERE email=?').get(email);
  if (ex) {
    db.prepare('UPDATE users SET name=?, role=?, pw=? WHERE id=?').run(name, role, hashPw(password), ex.id);
  } else {
    db.prepare('INSERT INTO users(email,name,role,pw) VALUES(?,?,?,?)').run(email, name, role, hashPw(password));
  }
}

// Creates default rules and (re)creates the two logins from .env.
function seed() {
  if (!db.prepare('SELECT 1 FROM rules').get()) {
    // $1,200 monthly budget, $430 already spent, $100 auto-approve limit
    db.prepare('INSERT INTO rules(id,total,base,auto_limit) VALUES(1,?,?,?)').run(120000, 43000, 10000);
  }
  for (const [p, role] of [['REQUESTER', 'requester'], ['MANAGER', 'manager']]) {
    const email = process.env[p + '_EMAIL'];
    const pw = process.env[p + '_PASSWORD'];
    if (!email || !pw) {
      console.warn(`[seed] ${p}_EMAIL / ${p}_PASSWORD not set in .env, skipping that login`);
      continue;
    }
    upsertUser(email, process.env[p + '_NAME'] || role, role, pw);
  }
}

function audit(requestId, actor, event) {
  db.prepare('INSERT INTO audit(request_id,ts,actor,event) VALUES(?,?,?,?)').run(requestId, Date.now(), actor, event);
}

module.exports = { db, hashPw, checkPw, upsertUser, seed, audit };
