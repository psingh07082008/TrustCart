const PDFDocument = require('pdfkit');

const usd = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (ms) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '-');

// Streams a PDF receipt built only from stored, verified payment data.
function writeReceipt(res, r, requesterName, trail, live) {
  const doc = new PDFDocument({ size: 'A4', margin: 54, info: { Title: 'TrustCart receipt ' + r.id } });
  doc.pipe(res);

  doc.fillColor('#001c64').fontSize(24).text('TrustCart', { continued: false });
  doc.fillColor('#5e6c75').fontSize(11).text('Payment receipt' + (live ? '' : ' (PayPal sandbox, no real money moved)'));
  doc.moveDown(1.2);

  const line = (k, v) => {
    doc.fillColor('#5e6c75').fontSize(10).text(k, { continued: false });
    doc.fillColor('#111111').fontSize(12).text(String(v == null ? '-' : v));
    doc.moveDown(0.5);
  };
  line('Order', r.id);
  line('Item', r.qty + ' x ' + r.item);
  line('Seller', r.seller);
  line('Category', r.category);
  line('Requested by', requesterName);
  line('Approved by', r.decided_by || '-');
  line('Total paid', usd(r.total_cents) + ' USD');
  line('Paid on', when(r.paid_at));
  line('Payer', [r.payer_name, r.payer_email].filter(Boolean).join(' - ') || '-');
  line('PayPal order ID', r.paypal_order_id);
  line('PayPal capture ID', r.paypal_capture_id);
  line('Risk check', r.risk_label + ' (' + r.risk_score + '/100)');

  doc.moveDown(0.6);
  doc.fillColor('#001c64').fontSize(13).text('Audit trail');
  doc.moveDown(0.3);
  doc.fillColor('#333333').fontSize(9);
  for (const a of trail) doc.text(when(a.ts) + '   ' + a.actor + ': ' + a.event);

  doc.end();
}

module.exports = { writeReceipt };
