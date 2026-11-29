import * as c from './_lib/core.mjs';
// Razorpay calls this on order.paid and retries until it gets a 2xx, so a Shiprocket outage is retried.
export async function POST(request) {
  const raw = await request.text();
  if (!c.webhookSignatureOk(raw, request.headers.get('x-razorpay-signature'))) return c.json({ error: 'bad signature' }, 401);
  try {
    const ev = JSON.parse(raw), id = ev?.payload?.order?.entity?.id;
    if (ev.event !== 'order.paid' || !/^order_\w+$/.test(id || '')) return c.json({ ignored: true });
    const order = await c.rzp('GET', '/orders/' + id); // trust Razorpay's record, not the payload
    if (order.status !== 'paid' || order.amount_paid !== order.amount) return c.json({ ignored: true });
    if (!order.notes?.cart) return c.json({ ignored: true }); // not from this store
    if (order.notes.shiprocket_id) return c.json({ done: true }); // repeat delivery of the same event
    if (!c.shipAllowed()) return c.json({ test: true });
    const sid = await c.createShipment(order);
    // Already handed to Shiprocket: if marking fails, log it but do not retry, or it would ship twice.
    await c.rzp('PATCH', '/orders/' + id, { notes: { ...order.notes, shiprocket_id: sid } }).catch(e => console.error('mark shipped:', e.message));
    return c.json({ done: true });
  } catch (e) { console.error(e.message); return c.json({ error: 'retry' }, 500); }
}
