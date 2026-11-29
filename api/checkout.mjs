import crypto from 'node:crypto';
import * as c from './_lib/core.mjs';
// Prices the bag on the server, checks the pincode, opens a Razorpay order.
export async function POST(request) {
  try {
    if (!c.isOpen()) return c.json({ error: 'Orders open soon. The store is not taking payments yet.' }, 503);
    const b = (await request.json().catch(() => null)) || {};
    const { lines, subtotal } = c.priceCart(b.items), who = c.cleanCustomer(b.customer), ship = c.shippingPaise();
    if (!(await c.deliverable(who.pincode, c.weightKg(lines)))) throw new c.UserError("Sorry, we can't deliver to that pincode yet.");
    // The total the shopper saw must be the total they pay.
    if (Number(b.total) !== subtotal + ship) throw new c.UserError('Prices changed since you opened this page. Please refresh and check the new total.');
    const order = await c.rzp('POST', '/orders', { amount: subtotal + ship, currency: 'INR',
      receipt: 'BIS-' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase(),
      notes: { ...who, cart: c.packCart(lines), ship_paise: String(ship) } });
    return c.json({ orderId: order.id, receipt: order.receipt, amount: order.amount, key: c.keyId() });
  } catch (e) { return c.fail(e); }
}
