(async () => {
  const S = { tab: 'shop', me: null, cfg: null, bud: null, orders: [], sig: '', form: { item: '', qty: 1, max: '', cat: 'Office supplies' },
    search: null, sel: 0, msg: null, busy: '', paying: false };
  const TABS = [['shop', 'Shop'], ['orders', 'My orders']];

  S.me = await api('/me');
  S.cfg = await api('/config');
  $('#ft').innerHTML = FOOT(S.cfg.live);

  async function refresh() {
    const [bud, orders] = await Promise.all([api('/budget'), api('/requests')]);
    S.bud = bud;
    const sig = JSON.stringify(orders.map((o) => [o.id, o.status, o.audit.length]));
    const changed = sig !== S.sig;
    S.sig = sig; S.orders = orders;
    return changed;
  }

  const readyCount = () => S.orders.filter((o) => o.status === 'approved').length;
  function header() {
    $('#hd').innerHTML = headerHtml(S.me, TABS, S.tab, { orders: readyCount() }, S.bud.left);
  }
  const msgH = () => (S.msg ? `<div class="al ${S.msg.k}" role="status">${esc(S.msg.t)}</div>` : '');

  /* ---------- shop ---------- */
  function shop() {
    const f = S.form;
    return `<section class="hero"><div class="in"><h1>Let AI shop for you. You stay in control.</h1><p>Tell TrustCart what you need. It checks every seller for scam signals, lets you choose, and asks your manager before anything is paid.</p></div></section>
<div class="in sec">${msgH()}<div class="grid"><div class="card"><h2 style="margin-bottom:16px">What do you want to buy?</h2>
<label class="f">Item<input id="fItem" maxlength="80" value="${esc(f.item)}" placeholder="e.g. standing desk, headphones, $40 gift card"></label>
<div class="two"><label class="f">Quantity<input id="fQty" type="number" min="1" max="1000" value="${esc(f.qty)}"></label><label class="f">Most you’ll spend ($)<input id="fMax" type="number" min="1" step="any" value="${esc(f.max)}"></label></div>
<label class="f">Category<select id="fCat">${S.cfg.categories.map((c) => `<option ${c === f.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
<button class="btn" data-a="search" ${S.busy ? 'disabled' : ''}>Find offers</button> <span class="mut">${usd(S.bud.left)} available</span></div>
<div id="res">${S.busy ? `<div class="card"><span class="spin"></span>${esc(S.busy)}</div>` : S.search ? offersHtml() : `<div class="card" style="text-align:center;padding:48px 22px"><h3>Your offers will appear here</h3><p class="mut">Describe an item to start.</p></div>`}</div></div></div>`;
  }

  function offersHtml() {
    const s = S.search, o = s.offers[S.sel];
    return `<h2 style="margin-bottom:6px">Choose an offer</h2><p class="mut" style="margin:0 0 18px">${s.rec >= 0 ? 'We recommend the lowest-priced offer that isn’t flagged.' : 'No safe offer fits your limit.'} You can pick any offer; flagged ones need your manager’s approval.</p>
<div class="offers">${s.offers.map((x, i) => `<article class="of ${i === S.sel ? 'on' : ''}">${i === s.rec ? '<span class="tag">Recommended</span>' : ''}<h3>${esc(x.seller)}</h3>
<div class="mut">${esc(x.age)} days on platform · ${esc(x.reviews)} reviews · ${x.days ? esc(x.days) + '-day delivery' : 'instant'}</div>
<div class="pr">${usd(x.totalCents)} <small>${usd(x.unitCents)} each</small></div>
<div><span class="badge ${esc(x.risk.label)}">${esc(x.risk.label)} risk · ${esc(x.risk.score)}</span>${x.totalCents > s.maxCents ? ' <span class="badge medium">Above limit</span>' : ''}</div>
<details><summary>Why this score</summary><ul>${x.risk.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul><p class="q">Listing text (treated as data): ${esc(x.text)}</p></details>
<button class="btn ${i === S.sel ? '' : 'ghost'} sm" data-a="sel" data-v="${i}" aria-pressed="${i === S.sel}">${i === S.sel ? 'Selected' : 'Choose this offer'}</button></article>`).join('')}</div>${checkout(o)}`;
  }

  function checkout(o) {
    const p = o.policy, short = o.totalCents > S.bud.left;
    return `<div class="card" style="margin-top:20px"><h3>Your order</h3><div class="row spread" style="margin:10px 0"><span>${esc(S.search.qty)} × ${esc(S.search.item)} from <b>${esc(o.seller)}</b></span><b>${usd(o.totalCents)}</b></div>
<div class="al ${p.action === 'override' ? 'bad' : p.action === 'auto' ? 'ok' : 'info'}">${esc(p.why)} ${p.action === 'auto' ? 'No manager step needed.' : 'It will go to your manager.'}</div>
${p.action === 'override' ? `<label class="f"><span><input type="checkbox" id="ack"> I understand this offer was flagged and I want to buy it anyway.</span></label><label class="f">Why do you want it?<input id="why" maxlength="300" placeholder="A short reason for the manager"></label>` : ''}
<button class="btn" data-a="submit" ${short || S.busy ? 'disabled' : ''}>${p.action === 'auto' ? 'Approve and continue to PayPal' : p.action === 'override' ? 'Request override approval' : 'Send for approval'}</button>${short ? ' <span class="mut">Not enough budget available.</span>' : ''}</div>`;
  }

  /* ---------- orders ---------- */
  function orders() {
    return `<div class="in sec">${msgH()}<h1 style="font-size:34px;margin-bottom:16px">My orders</h1>${S.orders.length ? S.orders.map((t) => `<div class="tx"><div class="row spread"><b>${esc(t.qty)} × ${esc(t.item)} · ${esc(t.seller)}</b><span class="st">${esc(statusLabel[t.status])}</span></div>
<div class="mut">${usd(t.totalCents)} · ${esc(when(t.created))} · ${esc(t.id)}</div><div style="margin:8px 0">${riskBadge(t)}${t.override ? ' <span class="badge high">Buy-anyway request</span>' : ''}</div>
${t.status === 'approved' ? `<p class="mut" style="margin:6px 0 0">Approved by ${esc(t.decidedBy)}. Pay ${usd(t.totalCents)} with PayPal:</p><div class="pay" id="pp-${esc(t.id)}"></div>` : ''}
${t.status === 'paid' ? `<div class="row" style="margin-top:10px"><a class="btn ghost sm" href="/api/requests/${encodeURIComponent(t.id)}/receipt.pdf" download>Download receipt (PDF)</a><span class="mut">PayPal order ${esc(t.orderId)}</span></div>` : ''}
<details style="margin-top:10px"><summary>Audit trail</summary><div class="log">${auditLog(t)}</div></details></div>`).join('') : '<div class="card" style="text-align:center;padding:40px"><h3>No purchases yet</h3><p class="mut">Find an offer on the Shop tab to get started.</p></div>'}</div>`;
  }

  /* ---------- PayPal ---------- */
  let sdk = null;
  function loadSdk() {
    if (!S.cfg.paypalClientId) return Promise.reject(new Error('PayPal is not configured on the server yet.'));
    if (sdk) return sdk;
    sdk = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://www.paypal.com/sdk/js?client-id=' + encodeURIComponent(S.cfg.paypalClientId) + '&currency=USD&intent=capture&components=buttons';
      s.onload = () => res(window.paypal);
      s.onerror = () => { sdk = null; rej(new Error('Could not load PayPal. Check your connection.')); };
      document.head.appendChild(s);
    });
    return sdk;
  }

  async function mountPay() {
    const ready = S.orders.filter((o) => o.status === 'approved');
    if (!ready.length) return;
    let paypal;
    try { paypal = await loadSdk(); } catch (e) { ready.forEach((o) => { const el = $('#pp-' + o.id); if (el) el.innerHTML = `<div class="al bad">${esc(e.message)}</div>`; }); return; }
    for (const o of ready) {
      const el = $('#pp-' + o.id);
      if (!el || el.dataset.done) continue;
      el.dataset.done = '1';
      paypal.Buttons({
        style: { layout: 'horizontal', height: 42, tagline: false },
        createOrder: async () => { S.paying = true; return (await api('/requests/' + o.id + '/paypal/order', { method: 'POST' })).orderId; },
        onApprove: async (data) => {
          try {
            await api('/requests/' + o.id + '/paypal/capture', { method: 'POST', body: { orderID: data.orderID } });
            S.msg = { k: 'ok', t: 'Payment complete. Your receipt is ready to download.' };
          } catch (e) { S.msg = { k: 'bad', t: e.message }; }
          S.paying = false; await refresh(); show();
        },
        onCancel: () => { S.paying = false; },
        onError: (e) => { S.paying = false; S.msg = { k: 'bad', t: 'PayPal reported a problem: ' + (e && e.message ? e.message : 'please try again') }; show(); }
      }).render(el).catch(() => {});
    }
  }

  /* ---------- actions ---------- */
  async function doSearch() {
    S.msg = null; S.search = null;
    S.busy = 'Searching sellers and checking risk…'; show();
    try {
      const f = S.form;
      S.search = await api('/search', { method: 'POST', body: { item: f.item, qty: f.qty, max: f.max, category: f.cat } });
      S.sel = Math.max(0, S.search.rec);
    } catch (e) { S.msg = { k: 'bad', t: e.message }; }
    S.busy = ''; show();
    const r = $('#res'); if (r && S.search) r.scrollIntoView({ behavior: 'smooth' });
  }
  async function doSubmit() {
    const o = S.search.offers[S.sel];
    S.busy = 'Sending…';
    try {
      const d = await api('/requests', { method: 'POST', body: { searchId: S.search.searchId, offerIndex: S.sel, reason: $('#why') ? $('#why').value : '', ack: $('#ack') ? $('#ack').checked : false } });
      S.search = null;
      S.msg = { k: 'ok', t: d.status === 'approved' ? 'Approved by policy. Pay with PayPal below.' : 'Sent to your manager. This page updates when they decide.' };
      S.tab = 'orders';
      await refresh();
    } catch (e) { S.msg = { k: 'bad', t: e.message }; }
    S.busy = ''; show();
  }

  function show() {
    header();
    $('#view').innerHTML = S.tab === 'shop' ? shop() : orders();
    if (S.tab === 'orders') mountPay();
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'tab') { S.tab = b.dataset.v; S.msg = null; show(); scrollTo(0, 0); }
    else if (a === 'search') doSearch();
    else if (a === 'sel') { S.sel = +b.dataset.v; show(); }
    else if (a === 'submit') doSubmit();
    else if (a === 'logout') logout();
  });
  document.addEventListener('input', (e) => {
    const i = e.target.id, v = e.target.value;
    if (i === 'fItem') S.form.item = v; else if (i === 'fQty') S.form.qty = v; else if (i === 'fMax') S.form.max = v; else if (i === 'fCat') S.form.cat = v;
  });

  // Live updates across laptops: poll every 6s. Never rebuild the page while a PayPal popup is open.
  setInterval(async () => {
    if (S.paying || document.hidden) return;
    try {
      const changed = await refresh();
      header();
      if (changed && S.tab === 'orders') show();
    } catch (e) {}
  }, 6000);

  await refresh();
  show();
})();
