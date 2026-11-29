import { isOpen, isTest, shippingPaise, json } from './_lib/core.mjs';
export function GET() { const open = isOpen(); return json({ open, test: open && isTest(), shipping: open ? shippingPaise() : null }); }
