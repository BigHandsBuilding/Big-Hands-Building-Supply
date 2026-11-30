# Big Hands Building Supplies website — working notes for Claude

## How the owner wants Claude to work
- When you think of a good improvement, **make the change yourself**, then loop back and check it
  (run it, test it, verify the live site after deploy), and finish with a short plain-English summary
  of what changed and why. Don't stop to ask first unless it needs information only the owner has,
  costs money, or changes prices/policies customers see.
- The owner is not a developer: summaries should say what changed for customers and staff, not code details.
- Emails go from info@bighandsbuildingsupplies.com.au.

## Project
- Node/Express app (`server.js`), static pages in `public/`, deployed to Vercel from `main`
  (project big-hands-building-supply, team big-hands2). Live: https://big-hands-building-supply-big-hands2.vercel.app
- Payments: Stripe Checkout (online) and Stripe invoices (pay in person, phone/counter orders).
- Accounts, staff roles, enquiries, jobs board, promotions, gallery, order statuses/edits: Supabase project `aynhkquiqziiyzpadqme`.
- Catalogue: `data/catalog.json` (imported from Shopify) with corrections in `data/overrides.json` (titles,
  descriptions, categories, hidden variants, bulk tiers, option-name fixes) — edit overrides, not the catalogue.
- Delivery pricing: `data/delivery_rules.json` + `data/delivery_routes.json` (road km and toll use per postcode,
  rebuilt with `scripts/build_routes.py`).

## Checking changes
- Test locally with a fake Stripe (no real orders) and Playwright before pushing; then confirm on the live site.
- Never create real Stripe orders or customers when testing.

## Deliveries & driver (added Nov 2026)
- Deliveries come from two places: website/phone orders (Stripe, order desk, `order_status.delivery_date` + 2-hour window) and
  MYOB deliveries booked in Outlook ("Inv45740/Suburb"), copied hourly into `calendar_deliveries` by the scheduled task
  "Import enquiry emails into the website". Office sees both in the Deliveries tab (`/api/office/schedule`), with a "Needs attention" list.
- A website order entered in MYOB stores `order_status.myob_ref`; a calendar booking with the same invoice number is treated as the same delivery.
- Driver app `/driver` (PWA): only the `driver` role can clock on/off, start/finish trips and take customer sign-offs (enforced in the
  database); office logins get a read-only view. Driver pay = warehouse hours (shift − break − trips) × hourly rate + fee per delivery
  (Staff tab → Driver hours & pay; rates in `driver_pay_rates`, office-only).
- Customers pay before delivery — the driver never collects money.

