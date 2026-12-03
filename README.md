# Amongst the Aspens

Website, direct booking engine and calendar hub for Amongst the Aspens, an off-grid tiny house in Saco, Maine. It replaces Lodgify.

- **Website:** home page, photo gallery, off-grid guide, rates, reviews, area guide, FAQ, and policies. All the words and photos are in `content/site.js`.
- **Booking:** a live calendar with nightly prices, then a quote with cleaning fee, dog fee and 9% Maine lodging tax, then Stripe Checkout. The guest pays a deposit (50% by default) and the balance is charged automatically to the saved card 7 days before arrival. Instant book and request-to-book are switched in admin.
- **Calendar hub:** reads the Airbnb, VRBO and Booking.com calendars every 10 minutes, and again right before any guest pays. Each channel gets its own export link containing every booked night except its own reservations, so nothing echoes back. A private "all bookings" link works with Google Calendar.
- **Admin** (`/admin`): today's view, month calendar across all channels, bookings and requests, seasonal rates, date blocks, channel links, lodging tax report with CSV, and reviews.
- **Safety nets:** dates are held while a guest pays, so two guests can't pay for the same nights. A failed calendar fetch never unblocks dates. You get an email if a channel stops syncing, if a double booking shows up, or if a balance charge fails.

## Run locally

```
npm install
ADMIN_PASSWORD=changeme123 SESSION_SECRET=dev npm start
npm test          # 17 end-to-end tests: pricing, sync, holds, exports, Stripe flow (faked), admin
```

## Deploy on Render

Create a **Web Service** from this repo:

- Build: `npm install`. Start: `npm start`.
- Plan: **Starter** (the free plan sleeps, which would stop calendar syncing).
- **Disk:** 1 GB mounted at `/var/data`.

Environment variables:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DB_PATH` | `/var/data/aspens.db` |
| `SITE_URL` | `https://amongsttheaspens.com` |
| `CANONICAL_HOST` | `amongsttheaspens.com` (set only after the domain points at Render) |
| `ADMIN_PASSWORD` | 8+ characters (set it yourself in Render) |
| `SESSION_SECRET` | a long random string |
| `STRIPE_SECRET_KEY` | `sk_test_…` while testing, then `sk_live_…` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` from the Stripe webhook below |
| `SMTP_USER` / `SMTP_PASS` | Gmail address and app password used to send emails |
| `NOTIFY_EMAIL` | where booking alerts go |
| `MAIL_FROM` | optional, e.g. `"Amongst the Aspens" <you@gmail.com>` |
| `INSTAGRAM_TOKEN` | optional backup; normally you paste the token in admin → Instagram |

Stripe webhook: Developers → Webhooks → add endpoint `https://amongsttheaspens.com/stripe/webhook` with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `checkout.session.expired`.

## Launch checklist

1. Deploy on Render with **Stripe test keys**, then sign in at `/admin`.
2. **Rates & rules:** check the nightly prices, cleaning fee, pet fee, minimum nights, season dates, cancellation policy and arrival note.
3. **Channels:** paste in the Airbnb, VRBO and Booking.com export links (step 1). Then paste the website's three links into each channel (step 2).
4. Before cancelling Lodgify, copy any **future bookings that exist only in Lodgify** into admin as blocked dates. If Lodgify is connected to Airbnb, VRBO or Booking.com as a channel manager, disconnect it there first and switch those channels to calendar links.
5. Make a test booking with Stripe's test card `4242 4242 4242 4242` and check that the dates block on Airbnb after its next sync.
6. Switch to live Stripe keys and point the domain at Render (A record `@` → `216.24.57.1`, CNAME `www` → the onrender.com address). Then set `CANONICAL_HOST`.
7. Update the Airbnb, VRBO and Booking.com listings so they match the site: sleeps 5, dogs allowed with a fee, and AC runs on the generator.
8. Add your favorite reviews under **Reviews**.
9. Connect the live Instagram feed under **Instagram** (the page walks you through making the token). New posts show on the site within the hour, and the key renews itself weekly.

## Content to confirm

Lines marked `CONFIRM` in `content/site.js` are best guesses from the old listings: the bed layout per loft, how heat works, the AC/generator wording, and drive times to Ferry Beach, Camp Ellis and downtown Saco.
