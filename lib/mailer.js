// Sends email from info@ through Resend (https://resend.com). Switched on by setting RESEND_API_KEY in Vercel
// (and verifying bighandsbuildingsupplies.com.au in Resend with the DNS records it gives). Until then
// enabled() is false and the office dashboard falls back to "Reply in Outlook".
const FROM = process.env.MAIL_FROM || 'Big Hands Building Supplies <info@bighandsbuildingsupplies.com.au>';
const OFFICE = process.env.MAIL_COPY_TO || 'info@bighandsbuildingsupplies.com.au';

const enabled = () => !!process.env.RESEND_API_KEY;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => '$' + Number(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const SIGNATURE_TEXT = 'Kind regards,\nBig Hands Building Supplies\n60-68 Hampstead Road, Auburn NSW 2144\n1300 242 799 · 02 7901 9150\nwww.bighandsbuildingsupplies.com.au';
const SIGNATURE_HTML = '<p style="margin:16px 0 0;color:#333">Kind regards,<br><strong>Big Hands Building Supplies</strong><br>60-68 Hampstead Road, Auburn NSW 2144<br>1300 242 799 · 02 7901 9150<br><a href="https://www.bighandsbuildingsupplies.com.au">www.bighandsbuildingsupplies.com.au</a></p>';
const wrap = (inner) => `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:680px">${inner}</div>`;
const paras = (text) => esc(text).split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px">${p.replace(/\n/g, '<br>')}</p>`).join('');

// Sends one email. A copy goes to the office mailbox (BCC) so replies stay visible in Outlook.
async function send({ to, subject, text, html, replyTo }) {
  if (!enabled()) throw Object.assign(new Error('Email sending is not switched on yet.'), { code: 'mail_off' });
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], bcc: [OFFICE], reply_to: replyTo || OFFICE, subject, text, html }),
    signal: AbortSignal.timeout(15000),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.message || `Email service error (${r.status})`);
  return out.id;
}

// A reply to an enquiry: the staff member's words, signature, then the customer's message quoted.
function replyEmail({ body, original, when }) {
  const quoted = original ? `\n\n--- On ${when}, you wrote ---\n${original}` : '';
  const text = `${body}\n\n${SIGNATURE_TEXT}${quoted}`;
  const html = wrap(paras(body) + SIGNATURE_HTML + (original
    ? `<div style="margin-top:20px;padding-left:12px;border-left:3px solid #ccc;color:#666"><p style="margin:0 0 6px">On ${esc(when)}, you wrote:</p>${paras(original)}</div>` : ''));
  return { text, html };
}

// A quote: prices ex GST per line, then subtotal, GST and total (as in the sales procedure / printed quote).
function quoteEmail(q) {
  const exc = (n) => Math.round((n / 1.1) * 100) / 100;
  const rows = q.lines.map((l) => ({ ...l, unitEx: exc(l.price), amountEx: exc(l.price * l.qty), amountInc: Math.round(l.price * l.qty * 100) / 100 }));
  const totalInc = Math.round(rows.reduce((s, r) => s + r.amountInc, 0) * 100) / 100;
  const subtotal = Math.round(rows.reduce((s, r) => s + r.amountEx, 0) * 100) / 100;
  const gst = Math.round((totalInc - subtotal) * 100) / 100;
  const fmt = (d) => d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Australia/Sydney' });
  const valid = new Date(Date.now() + 30 * 864e5);
  const where = q.delivery ? `Delivery to: ${q.address || 'address to be confirmed'}` : 'Pick-up: Big Hands warehouse, 60-68 Hampstead Road, Auburn';
  const terms = `Prices are in AUD and valid for 30 days (until ${fmt(valid)}), subject to stock availability. To accept, reply to this email quoting ${q.ref}, call 1300 242 799, or visit us in Auburn. Material quantities are based on the information you provided — please check the list suits your project. Cut-to-size and custom items, and EPS roof panels, can't be returned. Full policies: www.bighandsbuildingsupplies.com.au/policies`;
  const td = 'padding:6px 8px;border-bottom:1px solid #e5e5e5';
  const html = wrap(`${q.message ? paras(q.message) : `<p>Hi ${esc(String(q.name).split(' ')[0])},</p><p>Thanks for your enquiry. Here is your quote.</p>`}
    <table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:14px">
      <tr><td style="padding:0 0 8px"><strong style="font-size:18px">QUOTE ${esc(q.ref)}</strong><br>Date ${fmt(new Date())} · Valid until ${fmt(valid)}</td>
          <td style="padding:0 0 8px;text-align:right">Bighands Building Supply Australia Pty Ltd<br>A.B.N. 36 617 480 396</td></tr></table>
    <p style="margin:0 0 8px"><strong>Prepared for:</strong> ${esc(q.name)}${q.phone ? ' · ' + esc(q.phone) : ''}<br>${esc(where)}</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <tr style="background:#f3f3f3"><th style="${td};text-align:right">Qty</th><th style="${td};text-align:left">Description</th><th style="${td};text-align:right">Unit (ex GST)</th><th style="${td};text-align:right">Amount (ex GST)</th></tr>
      ${rows.map((r) => `<tr><td style="${td};text-align:right">${r.qty}</td><td style="${td}">${esc(r.description)}${r.note ? `<br><strong>Note: ${esc(r.note)}</strong>` : ''}</td><td style="${td};text-align:right">${money(r.unitEx)}</td><td style="${td};text-align:right">${money(r.amountEx)}</td></tr>`).join('')}
      <tr><td colspan="3" style="${td};text-align:right">Subtotal (ex GST)</td><td style="${td};text-align:right">${money(subtotal)}</td></tr>
      <tr><td colspan="3" style="${td};text-align:right">GST</td><td style="${td};text-align:right">${money(gst)}</td></tr>
      <tr><td colspan="3" style="${td};text-align:right"><strong>Total (inc GST)</strong></td><td style="${td};text-align:right"><strong>${money(totalInc)}</strong></td></tr>
    </table>
    ${q.notes ? `<p style="margin:12px 0 0"><strong>Notes:</strong> ${esc(q.notes)}</p>` : ''}
    <p style="margin:14px 0 0;font-size:12.5px;color:#555">${esc(terms)}</p>${SIGNATURE_HTML}`);
  const text = `${q.message || `Hi ${String(q.name).split(' ')[0]},\n\nThanks for your enquiry. Here is your quote.`}\n\nQUOTE ${q.ref}\n${where}\n\n` +
    rows.map((r) => `${r.qty} × ${r.description}${r.note ? ` (Note: ${r.note})` : ''} — ${money(r.unitEx)} ex GST each = ${money(r.amountEx)}`).join('\n') +
    `\n\nSubtotal (ex GST): ${money(subtotal)}\nGST: ${money(gst)}\nTotal (inc GST): ${money(totalInc)}\n${q.notes ? `\nNotes: ${q.notes}\n` : ''}\n${terms}\n\n${SIGNATURE_TEXT}`;
  return { text, html, totalInc, subtotal, gst };
}

module.exports = { enabled, send, replyEmail, quoteEmail };
