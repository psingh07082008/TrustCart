require('dotenv').config();
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { db, checkPw, seed, audit } = require('./lib/db');
const risk = require('./lib/risk');
const pp = require('./lib/paypal');
const { writeReceipt } = require('./lib/receipt');

seed();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
const PROD = process.env.NODE_ENV === 'production';
const CATEGORIES = ['Office supplies', 'Furniture', 'Electronics', 'Software', 'Other'];
const PUB = path.join(__dirname, 'public');

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin'
  });
  next();
});
app.use(express.json({ limit: '50kb' }));

// CSRF guard: state-changing API calls must be JSON (browsers can't send that cross-site without a CORS preflight).
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.is('application/json')) {
    return res.status(415).json({ error: 'JSON required' });
  }
  next();
});

/* ---------- sessions ---------- */
const COOKIE = 'tc_sid';
const SESSION_MS = 12 * 3600 * 1000;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function cookies(req) {
  const o = {};
  for (const p of (req.headers.cookie || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return o;
}
function setCookie(res, value, maxAgeSec) {
  res.append('Set-Cookie', `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${PROD ? '; Secure' : ''}`);
}
app.use((req, res, next) => {
  const t = cookies(req)[COOKIE];
  req.user = null;
  if (t) {
    const row = db.prepare('SELECT u.id,u.email,u.name,u.role,s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?').get(sha(t));
    if (row && row.expires > Date.now()) req.user = { id: row.id, email: row.email, name: row.name, role: row.role };
  }
  next();
});
const needLogin = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please log in' }));
const needRole = (role) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  if (req.user.role !== role) return res.status(403).json({ error: 'Only the ' + role + ' can do this' });
  next();
};

// Basic brute-force limiter for login: 8 failures per IP per 15 minutes.
const fails = new Map();
function tooMany(ip) {
  const f = fails.get(ip);
  return f && f.n >= 8 && Date.now() - f.t < 15 * 60 * 1000;
}
function noteFail(ip) {
  const f = fails.get(ip);
  if (!f || Date.now() - f.t > 15 * 60 * 1000) fails.set(ip, { n: 1, t: Date.now() });
  else f.n++;
}

app.post('/api/login', (req, res) => {
  if (tooMany(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const { email, password } = req.body || {};
  const u = typeof email === 'string' && typeof password === 'string'
    ? db.prepare('SELECT * FROM users WHERE email=?').get(email.trim().toLowerCase()) : null;
  if (!u || !checkPw(password, u.pw)) {
    noteFail(req.ip);
    return res.status(401).json({ error: 'Wrong email or password' });
  }
  fails.delete(req.ip);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(sha(token), u.id, Date.now() + SESSION_MS);
  setCookie(res, token, SESSION_MS / 1000);
  res.json({ role: u.role, name: u.name });
});
app.post('/api/logout', (req, res) => {
  const t = cookies(req)[COOKIE];
  if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(sha(t));
  setCookie(res, '', 0);
  res.json({ ok: true });
});
app.get('/api/me', needLogin, (req, res) => res.json(req.user));

app.get('/api/config', needLogin, (req, res) => res.json({
  paypalClientId: pp.configured() ? process.env.PAYPAL_CLIENT_ID : null,
  live: pp.isLive(),
  categories: CATEGORIES
}));

/* ---------- budget & rules ---------- */
const rulesRow = () => db.prepare('SELECT * FROM rules WHERE id=1').get();
function budget() {
  const r = rulesRow();
  const sumOf = (...st) => db.prepare(`SELECT COALESCE(SUM(total_cents),0) s FROM requests WHERE status IN (${st.map(() => '?').join(',')})`).get(...st).s;
  const paid = sumOf('paid');
  const held = sumOf('pending', 'approved');
  return { total: r.total, base: r.base, auto: r.auto_limit, paid, held, left: r.total - r.base - paid - held };
}
app.get('/api/budget', needLogin, (req, res) => res.json(budget()));
app.put('/api/rules', needRole('manager'), (req, res) => {
  const c = (v) => Math.round(Number(v) * 100);
  const total = c(req.body.total), base = c(req.body.base), auto = c(req.body.auto);
  if (![total, base, auto].every((n) => Number.isFinite(n) && n >= 0 && n < 1e10)) return res.status(400).json({ error: 'Enter valid amounts' });
  db.prepare('UPDATE rules SET total=?, base=?, auto_limit=? WHERE id=1').run(total, base, auto);
  res.json(budget());
});

/* ---------- requests ---------- */
const reqView = (r) => ({
  id: r.id, item: r.item, qty: r.qty, category: r.category, seller: r.seller, totalCents: r.total_cents,
  riskScore: r.risk_score, riskLabel: r.risk_label, riskReasons: JSON.parse(r.risk_reasons),
  override: !!r.override, reason: r.reason, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at,
  orderId: r.paypal_order_id, captureId: r.paypal_capture_id, paidAt: r.paid_at, created: r.created,
  requesterName: r.requester_name,
  audit: db.prepare('SELECT ts,actor,event FROM audit WHERE request_id=? ORDER BY id').all(r.id)
});
const SEL = 'SELECT r.*, u.name AS requester_name FROM requests r JOIN users u ON u.id=r.requester_id';

app.get('/api/requests', needLogin, (req, res) => {
  const rows = req.user.role === 'manager'
    ? db.prepare(SEL + ' ORDER BY r.created DESC LIMIT 300').all()
    : db.prepare(SEL + ' WHERE r.requester_id=? ORDER BY r.created DESC LIMIT 300').all(req.user.id);
  res.json(rows.map(reqView));
});

app.post('/api/search', needRole('requester'), async (req, res) => {
  try {
    const item = String(req.body.item || '').trim().slice(0, 80);
    const qty = Math.floor(Number(req.body.qty));
    const maxCents = Math.round(Number(req.body.max) * 100);
    const category = CATEGORIES.includes(req.body.category) ? req.body.category : 'Other';
    if (!item || !(qty >= 1 && qty <= 1000) || !(maxCents > 0)) return res.status(400).json({ error: 'Enter what to buy, a quantity and the most you want to spend.' });
    const b = budget();
    if (maxCents > b.left) return res.status(400).json({ error: 'That limit is more than the $' + (b.left / 100).toFixed(2) + ' available. Lower it, or ask the manager to raise the budget.' });

    const offers = risk.gen(item, qty, maxCents);
    const ai = await risk.aiRead(offers);
    offers.forEach((o, i) => { o.risk = risk.assess(o, ai[i]); o.policy = risk.policy(o, maxCents, b.auto); });
    const ok = offers.map((o, i) => i).filter((i) => offers[i].risk.label !== 'high' && offers[i].totalCents <= maxCents)
      .sort((a, c) => offers[a].totalCents - offers[c].totalCents);
    const rec = ok.length ? ok[0] : -1;
    const flagged = offers.filter((o) => o.risk.label === 'high').length;
    const id = crypto.randomUUID();
    db.prepare('DELETE FROM searches WHERE created < ?').run(Date.now() - 3600 * 1000);
    db.prepare('INSERT INTO searches(id,user_id,item,qty,max_cents,category,offers,rec,flagged,created) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id, req.user.id, item, qty, maxCents, category, JSON.stringify(offers), rec, flagged, Date.now());
    res.json({
      searchId: id, item, qty, maxCents, category, rec,
      offers: offers.map((o) => ({
        seller: o.seller, age: o.age, reviews: o.reviews, days: o.days, text: o.text,
        unitCents: o.unitCents, totalCents: o.totalCents, risk: o.risk, policy: o.policy
      }))
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Search failed' });
  }
});

app.post('/api/requests', needRole('requester'), (req, res) => {
  const { searchId, offerIndex, reason, ack } = req.body || {};
  const s = db.prepare('SELECT * FROM searches WHERE id=? AND user_id=?').get(String(searchId || ''), req.user.id);
  if (!s) return res.status(400).json({ error: 'That search expired. Please search again.' });
  const offers = JSON.parse(s.offers);
  const o = offers[Number(offerIndex)];
  if (!o) return res.status(400).json({ error: 'Choose an offer first.' });

  const b = budget();
  const p = risk.policy(o, s.max_cents, b.auto); // recomputed with the current rules
  const why = String(reason || '').trim().slice(0, 300);
  if (p.action === 'override' && (ack !== true || why.length < 5)) return res.status(400).json({ error: 'To buy a flagged offer, tick the box and give a short reason.' });
  if (o.totalCents > b.left) return res.status(400).json({ error: 'Not enough budget available for this offer.' });

  const id = 'TC-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const status = p.action === 'auto' ? 'approved' : 'pending';
  const tx = db.transaction(() => {
    // Single-use: remove the search so the same offer can't be submitted twice.
    if (!db.prepare('DELETE FROM searches WHERE id=?').run(s.id).changes) throw new Error('used');
    db.prepare(`INSERT INTO requests(id,requester_id,item,qty,category,max_cents,seller,listing_text,total_cents,risk_score,risk_label,risk_reasons,override,reason,status,decided_by,decided_at,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, req.user.id, s.item, s.qty, s.category, s.max_cents, o.seller, o.text, o.totalCents, o.risk.score, o.risk.label,
        JSON.stringify(o.risk.reasons), p.action === 'override' ? 1 : 0, why || null, status,
        status === 'approved' ? 'Policy (auto-approve)' : null, status === 'approved' ? Date.now() : null, Date.now());
    audit(id, req.user.name, 'Request created for $' + (o.totalCents / 100).toFixed(2));
    audit(id, 'System', 'Policy: ' + p.action + ' (' + p.why + ')');
    if (s.rec >= 0 && Number(offerIndex) !== s.rec) audit(id, req.user.name, "Chose a different offer than the agent's recommendation");
    if (status === 'approved') audit(id, 'System', 'Approved by policy. Waiting for PayPal payment');
  });
  try { tx(); } catch (e) { return res.status(409).json({ error: 'That search was already submitted.' }); }
  res.json({ id, status });
});

app.post('/api/requests/:id/decision', needRole('manager'), (req, res) => {
  const r = db.prepare('SELECT * FROM requests WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  if (r.requester_id === req.user.id) return res.status(403).json({ error: 'You cannot approve your own request' });
  const approve = req.body && req.body.approve === true;
  const status = approve ? 'approved' : 'rejected';
  const changed = db.prepare("UPDATE requests SET status=?, decided_by=?, decided_at=? WHERE id=? AND status='pending'").run(status, req.user.name, Date.now(), r.id).changes;
  if (!changed) return res.status(409).json({ error: 'This request was already decided' });
  audit(r.id, req.user.name, approve ? 'Approved' : 'Rejected');
  res.json({ status });
});

/* ---------- payments ---------- */
const busy = new Set();
function markPaid(id, orderId, captureId, payerName, payerEmail, actor) {
  return db.transaction(() => {
    const changed = db.prepare("UPDATE requests SET status='paid', paypal_order_id=?, paypal_capture_id=?, payer_name=?, payer_email=?, paid_at=? WHERE id=? AND status='approved'")
      .run(orderId, captureId, payerName, payerEmail, Date.now(), id).changes;
    if (changed) audit(id, actor, 'PayPal capture ' + captureId + ' COMPLETED; amount matches the approved total');
    return !!changed;
  })();
}

function ownApproved(req, res) {
  const r = db.prepare('SELECT * FROM requests WHERE id=?').get(req.params.id);
  if (!r || r.requester_id !== req.user.id) { res.status(404).json({ error: 'Not found' }); return null; }
  return r;
}

app.post('/api/requests/:id/paypal/order', needRole('requester'), async (req, res) => {
  if (!pp.configured()) return res.status(503).json({ error: 'PayPal is not configured on the server' });
  const r = ownApproved(req, res); if (!r) return;
  if (r.status !== 'approved') return res.status(409).json({ error: 'This request is not approved for payment' });
  try {
    const order = await pp.createOrder(r);
    db.prepare('UPDATE requests SET paypal_order_id=? WHERE id=?').run(order.id, r.id);
    audit(r.id, 'System', 'PayPal order ' + order.id + ' created for $' + pp.money(r.total_cents));
    res.json({ orderId: order.id });
  } catch (e) {
    console.error('create order', e.paypal || e);
    res.status(502).json({ error: 'Could not start the PayPal payment: ' + e.message });
  }
});

app.post('/api/requests/:id/paypal/capture', needRole('requester'), async (req, res) => {
  const r = ownApproved(req, res); if (!r) return;
  if (r.status === 'paid') return res.json({ status: 'paid' }); // webhook may have won the race
  if (r.status !== 'approved') return res.status(409).json({ error: 'This request is not approved for payment' });
  const orderId = String((req.body && req.body.orderID) || '');
  if (!orderId || orderId !== r.paypal_order_id) return res.status(400).json({ error: 'That PayPal order does not belong to this request' });
  if (busy.has(r.id)) return res.status(409).json({ error: 'Payment is already being processed' });
  busy.add(r.id);
  try {
    let order;
    try { order = await pp.captureOrder(orderId); }
    catch (e) {
      const already = (e.details || []).some((d) => d.issue === 'ORDER_ALREADY_CAPTURED');
      if (!already) throw e;
      order = await pp.getOrder(orderId);
    }
    const { capture, payerEmail, payerName } = pp.readCapture(order);
    if (!pp.captureMatches(capture, r)) {
      audit(r.id, 'System', 'PayPal capture did not match: status ' + (capture && capture.status));
      return res.status(402).json({ error: 'PayPal did not complete this payment (status: ' + ((capture && capture.status) || order.status) + '). Nothing was marked as paid.' });
    }
    markPaid(r.id, orderId, capture.id, payerName, payerEmail, 'PayPal');
    res.json({ status: 'paid' });
  } catch (e) {
    console.error('capture', e.paypal || e);
    res.status(502).json({ error: 'Could not complete the payment: ' + e.message });
  } finally {
    busy.delete(r.id);
  }
});

// Webhook: verified with PayPal, duplicates ignored, amount re-checked.
app.post('/api/paypal/webhook', async (req, res) => {
  try {
    const ev = req.body;
    if (!ev || !ev.id) return res.status(400).end();
    if (!(await pp.verifyWebhook(req.headers, ev))) return res.status(400).json({ error: 'bad signature' });
    if (db.prepare('SELECT 1 FROM webhook_events WHERE id=?').get(ev.id)) return res.json({ ok: true, duplicate: true });
    db.prepare('INSERT INTO webhook_events(id,type,received) VALUES(?,?,?)').run(ev.id, ev.event_type, Date.now());
    if (ev.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      const c = ev.resource || {};
      const r = db.prepare('SELECT * FROM requests WHERE id=?').get(String(c.custom_id || ''));
      if (r && pp.captureMatches(c, r)) {
        const orderId = (c.supplementary_data && c.supplementary_data.related_ids && c.supplementary_data.related_ids.order_id) || r.paypal_order_id;
        markPaid(r.id, orderId, c.id, null, null, 'PayPal webhook');
      }
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('webhook', e.message);
    res.status(500).end();
  }
});

app.get('/api/requests/:id/receipt.pdf', needLogin, (req, res) => {
  const r = db.prepare(SEL + ' WHERE r.id=?').get(req.params.id);
  if (!r || (req.user.role !== 'manager' && r.requester_id !== req.user.id)) return res.status(404).json({ error: 'Not found' });
  if (r.status !== 'paid') return res.status(409).json({ error: 'No receipt until the payment is complete' });
  const trail = db.prepare('SELECT ts,actor,event FROM audit WHERE request_id=? ORDER BY id').all(r.id);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${r.id}-receipt.pdf"` });
  writeReceipt(res, r, r.requester_name, trail, pp.isLive());
});

/* ---------- insights ---------- */
app.get('/api/insights', needRole('manager'), (req, res) => {
  const byCat = db.prepare("SELECT category, SUM(total_cents) cents FROM requests WHERE status='paid' GROUP BY category ORDER BY cents DESC").all();
  const count = (st) => db.prepare('SELECT COUNT(*) n FROM requests WHERE status=?').get(st).n;
  res.json({
    budget: budget(), byCategory: byCat, paid: count('paid'), pending: count('pending'),
    flagged: db.prepare('SELECT COALESCE(SUM(flagged),0) n FROM searches').get().n +
      db.prepare("SELECT COUNT(*) n FROM requests WHERE risk_label='high'").get().n
  });
});

/* ---------- pages ---------- */
const home = (u) => (u ? (u.role === 'manager' ? '/manager' : '/requester') : '/login');
app.get('/', (req, res) => res.redirect(home(req.user)));
app.get('/login', (req, res) => (req.user ? res.redirect(home(req.user)) : res.sendFile(path.join(PUB, 'login.html'))));
app.get('/requester', (req, res) => (req.user && req.user.role === 'requester' ? res.sendFile(path.join(PUB, 'requester.html')) : res.redirect(home(req.user))));
app.get('/manager', (req, res) => (req.user && req.user.role === 'manager' ? res.sendFile(path.join(PUB, 'manager.html')) : res.redirect(home(req.user))));
app.use('/assets', express.static(path.join(PUB, 'assets'), { maxAge: '1h' }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log('TrustCart running on http://localhost:' + port + ' (PayPal ' + (pp.isLive() ? 'LIVE' : 'sandbox') + (pp.configured() ? '' : ', NOT configured yet') + ')');
});
