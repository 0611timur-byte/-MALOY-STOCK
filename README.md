# MALOY STOCK — Telegram inventory bot

Telegram storefront with live stock display, pending orders, administrator approval, stock decrement only after approval, and customer-to-admin messaging.

## Features
- Customers see available stock; zero stock is clearly marked unavailable.
- Customers choose quantity and submit an order request.
- Requests do not reserve or decrement inventory.
- Admin approval atomically checks current stock and decrements it once.
- Admin can reject orders without changing stock.
- Admin commands: `/admin`, `/add Name | 10`, `/set PRODUCT_ID 10`, `/del PRODUCT_ID`.
- Customer contact button forwards messages to configured administrators; administrators can reply.

## Required Cloudflare Worker variables/secrets
- `BOT_TOKEN` — Telegram bot token (secret)
- `ADMIN_IDS` — comma-separated numeric Telegram user IDs
- `WEBHOOK_SECRET` — random secret used to validate Telegram webhook (secret)

D1 binding is `DB`. Set the real D1 database ID in `wrangler.toml`.

## Deployment
Deploy with Wrangler, then set Telegram webhook to:
`https://YOUR-WORKER.workers.dev`

Webhook URL setup:
`https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=https://YOUR-WORKER.workers.dev&secret_token=<WEBHOOK_SECRET>`

Never commit bot tokens or Cloudflare API tokens.
