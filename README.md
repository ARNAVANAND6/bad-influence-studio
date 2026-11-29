# Bad Influence Studio

Static storefront for badinfluencestudio.in, hosted on Vercel.
Every push to `main` deploys to production automatically.

## Orders: Razorpay + Shiprocket

Checkout stays "opening soon" until every variable below is set in Vercel (Project, Settings,
Environment Variables) and the site is redeployed. Never commit these values.

| Variable | Where it comes from |
| --- | --- |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay dashboard, API keys (start with Test mode) |
| `RAZORPAY_WEBHOOK_SECRET` | Any long random text; enter the same text in the Razorpay webhook |
| `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD` | Shiprocket, Settings, API: create an API user (not your login) |
| `SHIPROCKET_PICKUP_LOCATION` | Exact pickup address nickname in Shiprocket |
| `PICKUP_PINCODE` | Pincode of that pickup address |
| `SHIPPING_FEE_INR` | Flat fee charged per order in whole rupees; `0` for free |

Razorpay webhook: URL `https://www.badinfluencestudio.in/api/razorpay-webhook`, event `order.paid`.
Keep automatic capture on. Test keys take fake payments and never create shipments.

After changing a price, size or availability on a product page, run `node tools/build-catalog.mjs`.
Server checks with fake services: `node tools/mock-server.mjs check`.
Stock counts are not tracked; switch a size to unavailable on its product page when it sells out.
