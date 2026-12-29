// PayPal Orders v2 client. Secrets stay on the server.
const crypto = require('crypto');

const isLive = () => process.env.PAYPAL_ENV === 'live';
const BASE = () => (isLive() ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com');
const configured = () => !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);

let cached = null;
async function token() {
  if (cached && cached.exp > Date.now() + 30000) return cached.v;
  const auth = Buffer.from(process.env.PAYPAL_CLIENT_ID + ':' + process.env.PAYPAL_CLIENT_SECRET).toString('base64');
  const r = await fetch(BASE() + '/v1/oauth2/token', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials'
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('PayPal auth failed: ' + (j.error_description || r.status));
  cached = { v: j.access_token, exp: Date.now() + (j.expires_in || 300) * 1000 };
  return cached.v;
}

async function api(method, path, body, headers = {}) {
  const t = await token();
  const r = await fetch(BASE() + path, {
    method,
    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.message || 'PayPal request failed (' + r.status + ')');
    e.status = r.status;
    e.details = j.details || [];
    e.paypal = j;
    throw e;
  }
  return j;
}

const money = (cents) => (cents / 100).toFixed(2);

async function createOrder(request) {
  return api('POST', '/v2/checkout/orders', {
    intent: 'CAPTURE',
    purchase_units: [{
      reference_id: request.id,
      custom_id: request.id,
      description: ('TrustCart ' + request.qty + ' x ' + request.item).slice(0, 120),
      amount: { currency_code: 'USD', value: money(request.total_cents) }
    }]
  }, { 'PayPal-Request-Id': 'tc-' + request.id + '-' + crypto.randomUUID() });
}

const captureOrder = (orderId) =>
  api('POST', '/v2/checkout/orders/' + encodeURIComponent(orderId) + '/capture', {}, { 'PayPal-Request-Id': 'tc-cap-' + orderId });

const getOrder = (orderId) => api('GET', '/v2/checkout/orders/' + encodeURIComponent(orderId));

// Pull the first capture and the payer out of a captured/fetched order.
function readCapture(order) {
  const cap = order && order.purchase_units && order.purchase_units[0] && order.purchase_units[0].payments &&
    order.purchase_units[0].payments.captures && order.purchase_units[0].payments.captures[0];
  const payer = order.payer || {};
  const nm = payer.name ? [payer.name.given_name, payer.name.surname].filter(Boolean).join(' ') : '';
  return { capture: cap || null, payerEmail: payer.email_address || null, payerName: nm || null };
}

// Check a capture really pays what was approved.
function captureMatches(capture, request) {
  return !!capture && capture.status === 'COMPLETED' &&
    capture.amount && capture.amount.currency_code === 'USD' &&
    capture.amount.value === money(request.total_cents);
}

async function verifyWebhook(headers, event) {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) throw new Error('PAYPAL_WEBHOOK_ID is not set');
  const j = await api('POST', '/v1/notifications/verify-webhook-signature', {
    auth_algo: headers['paypal-auth-algo'],
    cert_url: headers['paypal-cert-url'],
    transmission_id: headers['paypal-transmission-id'],
    transmission_sig: headers['paypal-transmission-sig'],
    transmission_time: headers['paypal-transmission-time'],
    webhook_id: webhookId,
    webhook_event: event
  });
  return j.verification_status === 'SUCCESS';
}

module.exports = { isLive, configured, createOrder, captureOrder, getOrder, readCapture, captureMatches, verifyWebhook, money };
