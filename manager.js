(async () => {
  const S = { tab: 'approvals', me: null, cfg: null, bud: null, reqs: [], sig: '', ins: null, msg: null };
  const TABS = [['approvals', 'Approvals'], ['activity', 'Activity'], ['insights', 'Insights'], ['rules', 'Rules']];

  S.me = await api('/me');
  S.cfg = await api('/config');
  $('#ft').innerHTML = FOOT(S.cfg.live);

  async function refresh() {
    const [bud, reqs] = await Promise.all([api('/budget'), api('/requests')]);
    S.bud = bud;
    const sig = JSON.stringify(reqs.map((o) => [o.id, o.status, o.audit.length]));
    const changed = sig !== S.sig;
    S.sig = sig; S.reqs = reqs;
    return changed;
  }
  const pend = () => S.reqs.filter((r) => r.status === 'pending');
  const header = () => { $('#hd').innerHTML = headerHtml(S.me, TABS, S.tab, { approvals: pend().length }, S.bud.left); };
  const msgH = () => (S.msg ? `<div class="al ${S.msg.k}" role="status">${esc(S.msg.t)}</div>` : '');

  function approvals() {
    const l = pend();
    return `<div class="in sec">${msgH()}<h1 style="font-size:34px;margin-bottom:10px">Approvals</h1>
<div class="card" style="margin:16px 0 24px;background:var(--cream)"><h3 style="margin-bottom:8px">Your role</h3><p style="margin:0">Requesters ask for purchases. You approve or reject the ones that are over the limit, medium risk or flagged. Small low-risk purchases are approved by policy, but the PayPal payment step always remains. This list updates on its own.</p></div>
${l.length ? l.map((t) => `<div class="tx"><div class="row spread"><b>${esc(t.qty)} × ${esc(t.item)} · ${esc(t.seller)}</b><b>${usd(t.totalCents)}</b></div>
<div class="mut">Requested by ${esc(t.requesterName)} · ${esc(when(t.created))} · ${esc(t.id)}</div>
<div style="margin:8px 0">${riskBadge(t)} ${t.override ? '<span class="badge high">Buy-anyway request</span>' : ''}</div>
${t.reason ? `<p class="mut" style="margin:0 0 8px">Reason given: ${esc(t.reason)}</p>` : ''}
<details><summary>Risk details</summary><ul>${t.riskReasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></details>
<div class="row" style="margin-top:12px"><button class="btn sm" data-a="ok" data-v="${esc(t.id)}">Approve</button><button class="btn ghost sm" data-a="no" data-v="${esc(t.id)}">Reject</button></div></div>`).join('')
  : '<div class="card" style="text-align:center;padding:40px"><h3>Nothing waiting</h3><p class="mut">Requests that need your approval appear here.</p></div>'}</div>`;
  }

  function activity() {
    return `<div class="in sec">${msgH()}<h1 style="font-size:34px;margin-bottom:16px">Activity</h1>${S.reqs.length ? S.reqs.map((t) => `<div class="tx"><div class="row spread"><b>${esc(t.qty)} × ${esc(t.item)} · ${esc(t.seller)}</b><span class="st">${esc(statusLabel[t.status])}</span></div>
<div class="mut">${usd(t.totalCents)} · ${esc(t.requesterName)} · ${esc(when(t.created))} · ${esc(t.id)}</div><div style="margin:8px 0">${riskBadge(t)}</div>
${t.status === 'paid' ? `<div class="row"><a class="btn ghost sm" href="/api/requests/${encodeURIComponent(t.id)}/receipt.pdf" download>Download receipt (PDF)</a><span class="mut">PayPal order ${esc(t.orderId)}</span></div>` : ''}
<details style="margin-top:10px"><summary>Audit trail</summary><div class="log">${auditLog(t)}</div></details></div>`).join('') : '<div class="card" style="text-align:center;padding:40px"><h3>No purchases yet</h3></div>'}</div>`;
  }

  function insights() {
    const i = S.ins; if (!i) return '<div class="in sec"><span class="spin"></span>Loading…</div>';
    const b = i.budget, used = b.base + b.paid + b.held, mx = Math.max(1, ...i.byCategory.map((c) => c.cents));
    return `<div class="in sec"><h1 style="font-size:34px;margin-bottom:16px">Insights</h1><div class="kpi"><div class="card"><b>${usd(b.left)}</b>Available</div><div class="card"><b>${esc(i.paid)}</b>Purchases paid</div><div class="card"><b>${esc(i.flagged)}</b>High-risk offers flagged</div><div class="card"><b>${esc(i.pending)}</b>Waiting for approval</div></div>
<div class="card"><h3 style="margin-bottom:12px">Budget</h3><div class="bar"><div style="width:${Math.min(100, used / Math.max(1, b.total) * 100)}%"></div></div><p class="mut">${usd(used)} of ${usd(b.total)} used or reserved</p>
<h3 style="margin:20px 0 12px">Paid spend by category</h3>${i.byCategory.length ? i.byCategory.map((c) => `<div class="row spread"><span>${esc(c.category)}</span><b>${usd(c.cents)}</b></div><div class="bar" style="margin:4px 0 12px"><div style="width:${c.cents / mx * 100}%"></div></div>`).join('') : '<p class="mut">Paid purchases will show up here.</p>'}</div></div>`;
  }

  function rules() {
    const b = S.bud, n = (id, l, v) => `<label class="f">${l}<input type="number" min="0" step="any" id="${id}" value="${(v / 100).toFixed(2)}"></label>`;
    return `<div class="in sec">${msgH()}<h1 style="font-size:34px;margin-bottom:6px">Rules</h1><p class="mut" style="margin:0 0 20px">Changes apply to everyone right away.</p><div class="card" style="max-width:560px">
${n('rTot', 'Monthly team budget ($)', b.total)}${n('rBase', 'Already spent this month ($)', b.base)}${n('rAuto', 'Auto-approve up to ($)', b.auto)}<button class="btn" data-a="save">Save rules</button></div></div>`;
  }

  async function show() {
    header();
    if (S.tab === 'insights' && !S.ins) { try { S.ins = await api('/insights'); } catch (e) {} }
    $('#view').innerHTML = { approvals, activity, insights, rules }[S.tab]();
  }

  async function act(fn, okMsg) {
    try { await fn(); S.msg = { k: 'ok', t: okMsg }; } catch (e) { S.msg = { k: 'bad', t: e.message }; }
    S.ins = null; await refresh(); show();
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a, v = b.dataset.v;
    if (a === 'tab') { S.tab = v; S.msg = null; S.ins = null; show(); scrollTo(0, 0); }
    else if (a === 'ok') act(() => api('/requests/' + v + '/decision', { method: 'POST', body: { approve: true } }), 'Approved. The requester can now pay with PayPal.');
    else if (a === 'no') act(() => api('/requests/' + v + '/decision', { method: 'POST', body: { approve: false } }), 'Rejected. The reserved budget is released.');
    else if (a === 'save') act(() => api('/rules', { method: 'PUT', body: { total: $('#rTot').value, base: $('#rBase').value, auto: $('#rAuto').value } }), 'Rules saved.');
    else if (a === 'logout') logout();
  });

  // Live updates: poll every 6s, but never rebuild the Rules form while someone is typing in it.
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const changed = await refresh();
      header();
      if (changed && S.tab !== 'rules') { S.ins = null; show(); }
    } catch (e) {}
  }, 6000);

  await refresh();
  show();
})();
