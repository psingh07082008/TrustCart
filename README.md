# TrustCart

AI shopping with a safety check and manager approval before every PayPal payment.

- **Requester page** (`/requester`): search, compare risk-scored offers, send for approval, pay with PayPal, download the PDF receipt.
- **Manager page** (`/manager`): approve or reject requests, see all activity, insights, and edit the budget and auto-approve rules.
- Both pages talk to one server and one database, so they work on different laptops at the same time. They refresh every 6 seconds.

## What is real

- Logins with hashed passwords and server-side sessions. Roles are enforced on the server.
- Approvals are enforced on the server: a request cannot be paid until a manager approves it (or policy auto-approves a low-risk one under the limit), and nobody approves their own request.
- PayPal Orders v2: the server creates the order, the PayPal button collects the buyer's approval, the server captures it and checks that the captured amount equals the approved amount before marking it paid.
- PayPal webhook (`PAYMENT.CAPTURE.COMPLETED`) with signature verification and duplicate protection.
- PDF receipts built from the stored PayPal order ID, capture ID, payer and audit trail.

## What is still sample data

- **Seller listings** come from `gen()` in `lib/risk.js`. Real sellers need a product or marketplace API.
- **Risk scores** are rule-based plus an AI read. Set `ANTHROPIC_API_KEY` to have Claude do the AI read; otherwise built-in estimates are used.
- **Sandbox vs live**: with `PAYPAL_ENV=sandbox` the API calls are real but only test accounts pay and no real money moves. Going live needs a PayPal business account approved for live payments, live credentials, and `PAYPAL_ENV=live`.

## Run it

1. Install Node 22.13 or newer (the database is Node's built-in SQLite, so nothing needs compiling).
2. `npm install`
3. `cp .env.example .env` and fill in:
   - `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET` from https://developer.paypal.com/dashboard/applications/sandbox
   - `REQUESTER_EMAIL`/`REQUESTER_PASSWORD` and `MANAGER_EMAIL`/`MANAGER_PASSWORD` (8+ characters)
4. `npm start`, then open http://localhost:3000

Log in as the requester on one laptop and the manager on another.

## Two laptops

Deploy to a host so both laptops open the same URL (Render, Railway, Fly.io). Set `NODE_ENV=production` and the same variables in the host's settings, and keep `DB_PATH` on a persistent disk. For a quick local demo, run it on one laptop and open `http://<that-laptop-ip>:3000` from the other on the same Wi-Fi.

## PayPal webhook

PayPal must reach a public HTTPS URL. After deploying (or using a tunnel such as ngrok):

1. In the PayPal developer dashboard, open your app, then Webhooks, then add `https://YOUR-URL/api/paypal/webhook`.
2. Subscribe to `PAYMENT.CAPTURE.COMPLETED`.
3. Copy the Webhook ID into `PAYPAL_WEBHOOK_ID` and restart.

Payments still complete without the webhook, because the server captures the order itself. The webhook is the safety net for when a buyer closes the tab mid-payment.

## Test payments

Use the sandbox personal (buyer) test account from the PayPal dashboard (Testing Tools, Sandbox Accounts) to log in inside the PayPal popup.

## Adding or changing users

`npm run add-user -- someone@example.com "Name" manager 'a-strong-password'`

Users in `.env` are re-created from it on every start, so changing a password there changes the login.

## Files

- `server.js`: routes, sessions, approvals, payments, receipts
- `lib/db.js`: SQLite schema, users, audit log
- `lib/risk.js`: sample listings, risk rules, AI read, approval policy
- `lib/paypal.js`: PayPal Orders and webhook client
- `lib/receipt.js`: PDF receipt
- `public/`: login, requester and manager pages

## Hardening before real money

Add HTTPS only (the host usually does this), a Content-Security-Policy that allows PayPal's domains, password reset, and a request-rate limit on the whole API.
