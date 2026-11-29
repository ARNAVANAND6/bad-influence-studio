import { paymentSignatureOk, json } from './_lib/core.mjs';
// Only tells the shopper's page whether the payment is genuine. Shipping is done by the webhook.
export async function POST(request) {
  const b = (await request.json().catch(() => null)) || {};
  const ok = paymentSignatureOk(b.razorpay_order_id, b.razorpay_payment_id, b.razorpay_signature);
  return json({ ok }, ok ? 200 : 400);
}
