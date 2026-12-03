# Reusing this site for another short-term rental

This repo is Amongst the Aspens, and it's also the Real Easy Sites short-term rental template: a booking site, a direct booking engine, and a calendar hub for one property. A new host gets the same site by changing **content and theme files only**. No code changes.

## What a new host gets

- Home page: hero, facts, photo grid, sleeping, amenities, a section that answers guests' most common question, an after-dark section, a live availability and price calendar, next open weekends, reviews, an Instagram feed, the area, seasons, how a stay works, and an FAQ
- Photos page (every photo, grouped by room), booking page, booking status page, contact page with map and Facebook feed, and a policies page
- Direct bookings with Stripe: a deposit plus an automatic balance charge, or request-to-book
- Calendar sync with Airbnb, VRBO, Booking.com (and Lodgify or any iCal source), with safety nets against double bookings
- Admin: Today, Calendar, Bookings, Rates & rules, Channels, Lodging tax, Messages, Reviews, Instagram

## Steps for a new property (about 2 to 3 hours)

1. **Copy the repo.** Create a new GitHub repo under realeasysites and push this code to it.
2. **Photos.** Put the host's photos in `public/img/` as `name.webp` (1600 px wide) and `name-sm.webp` (700 px wide), plus `og-image.jpg` (1200 px). The conversion script used for Aspens is in the launch notes. Write real alt text for every photo.
3. **`content/site.js`**, top to bottom:
   - `brand`: name, short name (shown in admin), domain, property type, city, region, postal code, time zone, phone, map query, tax label, fonts link, Instagram handle
   - `hosts`, `footerBlurb`, `hero`, `facts`, `intro`, `sleeping`, `amenities`
   - `offgrid`: rename it to whatever the property's "most asked question" is (hot tub, ferry, stairs, no Wi-Fi…). The heading, lead and Q&A points are all editable. Set `video: null` unless you've made a loop from a real photo.
   - `night`, `seasons`, `howItWorks`, `area`, `faq`, `houseRules`, `ratings`, `galleryGroups` + `featured`, `instagramSeed`, `social`
   - Anything marked `CONFIRM` is a guess. Check it with the host.
4. **`public/css/theme.css`**: pull 4 to 6 colors from the property itself (siding, trim, cushions, wood). Keep text contrast at 4.5:1 or better; the accessibility check below will catch misses.
5. **`public/favicon.svg`**: recolor it, or swap in a simple mark.
6. **Deploy on Render.** Use the Starter plan with a 1 GB disk at `/var/data` (the site finds the disk on its own) and set `ADMIN_PASSWORD`. `SITE_URL`, Stripe keys and SMTP are covered in the README.
7. **In admin:**
   - Rates & rules: nightly rates, fees, tax rate, minimum stay, season, deposit, cancellation policy, arrival note
   - Channels: paste each platform's export link in, then paste the site's links into each platform
   - Reviews: add 3 to 6 real quotes
   - Instagram: connect it if the host wants a live feed
8. **Check it:**
   - `npm test` (all tests should pass)
   - the accessibility check (see the launch notes)
   - a phone and desktop pass of every page
   - a Stripe test-card booking

## Rules that keep the template honest

- **Only real photos of the property.** AI tools can add subtle motion to a real photo (a fire flickering), but never change the property, add things, or invent scenes. Check every frame against the original, and reject any clip that drifts, changes the light, or warps the building.
- **Every claim must come from the host.** Amenities, beds, rules and drive times need the host's confirmation before launch.
- **Taxes:** the tax label and rate are per property. The tax report only covers direct bookings, because platforms remit tax on their own bookings.
- **Calendar safety:** never turn off the empty-feed safety net or the booking-window warning. They exist because of real failure modes.

## Where things live

| What | Where |
|---|---|
| Words, photos, brand | `content/site.js` |
| Colors and fonts | `public/css/theme.css` (+ `brand.fontsHref`) |
| Prices, rules, season, policies | Admin → Rates & rules (stored in the database) |
| Calendar links | Admin → Channels |
| Page layout | `views/*.ejs` (same for every property) |
| Booking, payments, sync | `lib/` (same for every property) |
