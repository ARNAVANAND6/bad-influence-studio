// Local test: serves the site plus /api with FAKE Razorpay and Shiprocket. node tools/mock-server.mjs [closed]
// Nothing here talks to the real services. Run the checks only: node tools/mock-server.mjs check
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import assert from 'node:assert';
const mode = process.argv[2];
const E = { RAZORPAY_KEY_ID: 'rzp_live_mock', RAZORPAY_KEY_SECRET: 'mock-secret', RAZORPAY_WEBHOOK_SECRET: 'mock-hook', SHIPROCKET_EMAIL: 'mock@example.com',
  SHIPROCKET_PASSWORD: 'mock', SHIPROCKET_PICKUP_LOCATION: 'Primary', PICKUP_PINCODE: '110001', SHIPPING_FEE_INR: '79' };
for (const k in E) delete process.env[k];
if (mode !== 'closed') Object.assign(process.env, E);

export const state = { orders: {}, shipments: [], failShip: false, failPatch: false };
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), b = o.body ? JSON.parse(o.body) : null;
  if (u.host === 'api.razorpay.com') {
    if (o.method === 'POST') { const id = 'order_m' + (Object.keys(state.orders).length + 1); return J(state.orders[id] = { id, status: 'created', amount_paid: 0, created_at: 1796000000, ...b }); }
    const ord = state.orders[u.pathname.split('/').pop()];
    if (o.method === 'PATCH') { if (state.failPatch) return J({}, 500); ord.notes = b.notes; }
    return ord ? J(ord) : J({}, 404);
  }
  if (u.host === 'apiv2.shiprocket.in') {
    if (u.pathname.endsWith('/login')) return J({ token: 't' });
    if (u.pathname.includes('serviceability')) return J({ data: { available_courier_companies: u.searchParams.get('delivery_postcode') === '999999' ? [] : [{}] } });
    if (u.pathname.endsWith('/adhoc')) { if (state.failShip) return J({}, 500); state.shipments.push(b); return J({ order_id: 5000 + state.shipments.length }); }
  }
  throw new Error('unexpected network call to ' + u.host);
};
const api = {};
for (const n of ['config', 'checkout', 'verify', 'razorpay-webhook']) api[n] = await import(`../api/${n}.mjs`);
const sign = (m, s) => crypto.createHmac('sha256', s).update(m).digest('hex');
const post = (n, body, headers = {}) => api[n].POST(new Request('http://x/', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }));
export const hook = (id, secret = 'mock-hook', event = 'order.paid') => { const raw = JSON.stringify({ event, payload: { order: { entity: { id } } } }); return post('razorpay-webhook', raw, { 'x-razorpay-signature': sign(raw, secret) }); };
const pay = id => { const o = state.orders[id]; o.status = 'paid'; o.amount_paid = o.amount; };

if (mode === 'check') {
  const customer = { name: 'Test Person', email: 't@example.com', phone: '+91 98765 43210', address: '12 Test Street', city: 'Delhi', state: 'Delhi', pincode: '110001' };
  const go = async (over = {}) => { const r = await post('checkout', { customer, items: [{ id: '1001', qty: 2 }], total: 149900 * 2 + 7900, ...over }); return [r.status, await r.json()]; };
  let [s, o] = await go(); assert.equal(s, 200); assert.equal(o.amount, 307700); assert.ok(o.receipt.length <= 40);
  for (const [why, over] of Object.entries({ tampered: { total: 100 }, soldout: { items: [{ id: '1012', qty: 1 }] }, negative: { items: [{ id: '1001', qty: -1 }] }, fraction: { items: [{ id: '1001', qty: .5 }] },
    unknown: { items: [{ id: 'constructor', qty: 1 }] }, split: { items: [{ id: '1001', qty: 3 }, { id: '1001', qty: 3 }] }, empty: { items: [] }, nocust: { customer: null },
    pincode: { customer: { ...customer, pincode: '999999' } } })) assert.equal((await go(over))[0], 422, why);
  assert.equal((await post('checkout', 'not json')).status, 422);
  const id = o.orderId;
  assert.equal((await hook(id, 'wrong')).status, 401);
  assert.deepEqual(await (await hook(id)).json(), { ignored: true }, 'unpaid must not ship');
  pay(id); state.failShip = true; assert.equal((await hook(id)).status, 500, 'outage asks for a retry'); assert.equal(state.shipments.length, 0);
  state.failShip = false; assert.equal((await hook(id)).status, 200); assert.equal(state.shipments.length, 1);
  await hook(id); assert.equal(state.shipments.length, 1, 'repeat event ships once');
  const sh = state.shipments[0]; assert.equal(sh.sub_total, 2998); assert.equal(sh.shipping_charges, 79); assert.equal(sh.billing_phone, '9876543210'); assert.equal(sh.order_items[0].units, 2);
  [, o] = await go(); pay(o.orderId); state.failPatch = true; assert.equal((await hook(o.orderId)).status, 200, 'shipped but unmarked must not retry'); state.failPatch = false;
  [, o] = await go(); pay(o.orderId); const before = state.shipments.length; process.env.RAZORPAY_KEY_ID = 'rzp_test_x'; await hook(o.orderId); assert.equal(state.shipments.length, before, 'test keys never ship'); process.env.RAZORPAY_KEY_ID = E.RAZORPAY_KEY_ID;
  assert.equal((await post('verify', { razorpay_order_id: 'a', razorpay_payment_id: 'b', razorpay_signature: sign('a|b', 'mock-secret') })).status, 200);
  assert.equal((await post('verify', { razorpay_order_id: 'a', razorpay_payment_id: 'b', razorpay_signature: 'x' })).status, 400);
  delete process.env.SHIPROCKET_PASSWORD; assert.equal((await (await api.config.GET()).json()).open, false); assert.equal((await go())[0], 503);
  console.log('all checks passed'); process.exit(0);
}
const FAKE = `window.Razorpay=function(o){this.open=async()=>{const r=await(await fetch('/mock/pay?id='+o.order_id)).json();o.handler(r)}}`;
const T = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png' };
http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x'); const chunks = []; for await (const c of q) chunks.push(c);
  const m = u.pathname.match(/^\/api\/([\w-]+)$/);
  if (u.pathname === '/mock/pay') { const id = u.searchParams.get('id'); pay(id); await hook(id); return r.end(JSON.stringify({ razorpay_order_id: id, razorpay_payment_id: 'pay_1', razorpay_signature: sign(id + '|pay_1', 'mock-secret') })); }
  if (u.pathname === '/mock/state') return r.end(JSON.stringify(state));
  if (m && api[m[1]]) { const f = api[m[1]][q.method]; const x = await f(new Request('http://x' + q.url, { method: q.method, headers: q.headers, body: q.method === 'POST' ? Buffer.concat(chunks) : undefined })); r.writeHead(x.status, { 'Content-Type': 'application/json' }); return r.end(await x.text()); }
  const root = process.cwd(), f = path.join(root, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
  if (!f.startsWith(root) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); return r.end(); }
  let b = fs.readFileSync(f); if (f.endsWith('checkout.html')) b = b.toString().replace('<script src="assets/catalog.js">', `<script>${FAKE}</script><script src="assets/catalog.js">`);
  r.writeHead(200, { 'Content-Type': T[f.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'no-store' }); r.end(b);
}).listen(process.env.PORT || 4747, '127.0.0.1', () => console.log('mock store up'));
