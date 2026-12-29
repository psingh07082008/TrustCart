const $ = (q) => document.querySelector(q);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (cents) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (ms) => new Date(ms).toLocaleString();

async function api(path, opts = {}) {
  const r = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  if (r.status === 401 && path !== '/login') { location.href = '/login'; throw new Error('Please log in'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong (' + r.status + ')');
  return d;
}

function headerHtml(me, tabs, current, badges, leftCents) {
  return `<a class="logo" href="/"><span class="mk"><i></i><i></i></span>TrustCart</a>
<nav aria-label="Main">${tabs.map(([k, l]) => `<button data-a="tab" data-v="${k}" ${current === k ? 'aria-current="page"' : ''}>${esc(l)}${badges[k] ? ` (${badges[k]})` : ''}</button>`).join('')}</nav>
<div class="tools"><span class="chip">${usd(leftCents)} available</span><span class="chip">${esc(me.name)} · ${esc(me.role)}</span><button class="btn ghost sm" data-a="logout">Log out</button></div>`;
}

async function logout() { try { await api('/logout', { method: 'POST' }); } catch (e) {} location.href = '/login'; }

const FOOT = (live) => `<footer><div class="in"><p>${live ? 'Live payments: real money moves through PayPal.' : 'PayPal sandbox: real PayPal API calls, test accounts only, no real money moves.'} Seller listings are generated samples, and risk scores are estimates on that sample data, not statements about real sellers.</p><b>TrustCart</b></div></footer>`;

const statusLabel = { pending: 'Waiting for approval', approved: 'Approved, ready to pay', rejected: 'Rejected', paid: 'Paid' };
const riskBadge = (r) => `<span class="badge ${esc(r.riskLabel)}">${esc(r.riskLabel)} risk · ${esc(r.riskScore)}</span>`;
const auditLog = (r) => esc(r.audit.map((a) => when(a.ts) + '  ' + a.actor + ': ' + a.event).join('\n'));
