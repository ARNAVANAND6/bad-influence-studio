import crypto from 'node:crypto';
import { CATALOG } from './catalog.mjs';

const env = k => (process.env[k] || '').trim();
const REQUIRED = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'SHIPROCKET_EMAIL',
  'SHIPROCKET_PASSWORD', 'SHIPROCKET_PICKUP_LOCATION', 'PICKUP_PINCODE', 'SHIPPING_FEE_INR'];
export const isOpen = () => REQUIRED.every(env) && /^\d+$/.test(env('SHIPPING_FEE_INR'));
export const isTest = () => env('RAZORPAY_KEY_ID').startsWith('rzp_test_');
export const keyId = () => env('RAZORPAY_KEY_ID');
export const shippingPaise = () => Number(env('SHIPPING_FEE_INR')) * 100;

export class UserError extends Error {}
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export function fail(e) {
  if (e instanceof UserError) return json({ error: e.message }, 422);
  console.error(e.message); // never log request bodies: they hold customer details
  return json({ error: 'Something broke on our side. You have not been charged. Please try again.' }, 502);
}

/* ---- cart ---- */
export function priceCart(items) {
  if (!Array.isArray(items) || !items.length) throw new UserError('Your bag is empty.');
  if (items.length > 20) throw new UserError('Too many different items in one order.');
  const seen = new Map();
  for (const it of items) {
    const id = String(it?.id), qty = Number(it?.qty);
    const v = Object.hasOwn(CATALOG, id) ? CATALOG[id] : null;
    if (!v) throw new UserError('An item in your bag is no longer sold.');
    if (!v.available) throw new UserError(`${v.title} (${v.variant}) is sold out.`);
    if (!Number.isInteger(qty) || qty < 1) throw new UserError('Bad quantity.');
    seen.set(id, (seen.get(id) || 0) + qty);
  }
  const lines = [...seen].map(([id, qty]) => {
    if (qty > 5) throw new UserError(`Max 5 of ${CATALOG[id].title} (${CATALOG[id].variant}) per order.`);
    return { id, qty, ...CATALOG[id] };
  });
  return { lines, subtotal: lines.reduce((s, l) => s + l.price * l.qty, 0) };
}
export const packCart = lines => lines.map(l => `${l.id}x${l.qty}`).join(',');
export const unpackCart = s => s.split(',').map(x => { const [id, qty] = x.split('x'); return { id, qty: Number(qty), ...CATALOG[id] }; });
const unitKg = l => /hoodie/i.test(l.title) ? 0.7 : /long sleeve/i.test(l.title) ? 0.4 : 0.3; // estimates: replace with real weights
export const weightKg = lines => Math.max(0.5, Math.round(lines.reduce((s, l) => s + unitKg(l) * l.qty, 0) * 100) / 100);

export function cleanCustomer(c) {
  c = c || {};
  const t = (k, max) => String(c[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const out = { name: t('name', 80), email: t('email', 120), phone: t('phone', 20).replace(/\D/g, '').replace(/^(?:91|0)(?=\d{10}$)/, ''),
    address: t('address', 160), address2: t('address2', 80), city: t('city', 40), state: t('state', 40), pincode: t('pincode', 10) };
  if (out.name.length < 2) throw new UserError('Please enter your name.');
  if (!/^\S+@\S+\.\S+$/.test(out.email)) throw new UserError('Please enter a valid email.');
  if (!/^[6-9]\d{9}$/.test(out.phone)) throw new UserError('Please enter a 10-digit Indian mobile number.');
  if (out.address.length < 8) throw new UserError('Please enter your full address.');
  if (!out.city || !out.state) throw new UserError('Please enter your city and state.');
  if (!/^[1-9]\d{5}$/.test(out.pincode)) throw new UserError('Please enter a valid 6-digit pincode.');
  return out;
}

/* ---- HTTP ---- */
async function call(label, url, opts) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(8000) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${label} failed with ${r.status}`);
  return body;
}

/* ---- Razorpay ---- */
export const rzp = (method, path, body) => call('razorpay', 'https://api.razorpay.com/v1' + path, {
  method, body: body && JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${keyId()}:${env('RAZORPAY_KEY_SECRET')}`).toString('base64') } });
function hmacOk(message, secret, given) {
  if (!secret || typeof given !== 'string') return false;
  const want = Buffer.from(crypto.createHmac('sha256', secret).update(message).digest('hex')), got = Buffer.from(given);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
export const paymentSignatureOk = (o, p, s) => hmacOk(`${o}|${p}`, env('RAZORPAY_KEY_SECRET'), s);
export const webhookSignatureOk = (raw, s) => hmacOk(raw, env('RAZORPAY_WEBHOOK_SECRET'), s);

/* ---- Shiprocket ---- */
const SR = 'https://apiv2.shiprocket.in/v1/external';
let token = null, tokenAt = 0;
async function srHeaders() {
  if (!token || Date.now() - tokenAt > 24 * 3600e3) {
    const r = await call('shiprocket login', SR + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: env('SHIPROCKET_EMAIL'), password: env('SHIPROCKET_PASSWORD') }) });
    if (!r.token) throw new Error('shiprocket login: no token');
    token = r.token; tokenAt = Date.now();
  }
  return { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
}
export async function deliverable(pincode, kg) {
  const q = new URLSearchParams({ pickup_postcode: env('PICKUP_PINCODE'), delivery_postcode: pincode, weight: String(kg), cod: '0' });
  const headers = await srHeaders();
  const r = await fetch(`${SR}/courier/serviceability/?${q}`, { headers, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) return false;
  if (!r.ok) throw new Error('shiprocket serviceability failed with ' + r.status);
  const b = await r.json();
  return (b?.data?.available_courier_companies || []).length > 0;
}
export async function createShipment(order) {
  const n = order.notes, lines = unpackCart(n.cart), [first, ...rest] = n.name.split(' ');
  const when = new Date((order.created_at + 19800) * 1000).toISOString().slice(0, 16).replace('T', ' '); // IST
  const r = await call('shiprocket order', SR + '/orders/create/adhoc', { method: 'POST', headers: await srHeaders(), body: JSON.stringify({
    order_id: order.receipt, order_date: when, pickup_location: env('SHIPROCKET_PICKUP_LOCATION'),
    billing_customer_name: first, billing_last_name: rest.join(' '), billing_address: n.address, billing_address_2: n.address2 || '',
    billing_city: n.city, billing_pincode: n.pincode, billing_state: n.state, billing_country: 'India', billing_email: n.email, billing_phone: n.phone,
    shipping_is_billing: true, payment_method: 'Prepaid', shipping_charges: Number(n.ship_paise) / 100, sub_total: (order.amount - Number(n.ship_paise)) / 100,
    order_items: lines.map(l => ({ name: `${l.title} - ${l.variant}`, sku: l.sku, units: l.qty, selling_price: l.price / 100 })),
    length: 30, breadth: 25, height: Math.min(40, 4 * lines.reduce((s, l) => s + l.qty, 0)), weight: weightKg(lines) }) });
  if (!r.order_id) throw new Error('shiprocket order: not created');
  return String(r.order_id);
}
// Shiprocket has no sandbox: a test payment must not create a real shipment.
export const shipAllowed = () => !isTest() || env('SHIPROCKET_ALLOW_TEST') === '1';
