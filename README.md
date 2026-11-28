# Big Hands Building Supplies – new website

A replica of bighandsbuildingsupplies.com.au (currently on Shopify) as a standalone Node/Express site with Stripe Checkout.

## Run locally
    npm install
    STRIPE_SECRET_KEY=sk_test_...   # on Vercel: Settings → Environment Variables BASE_URL=http://localhost:3000 node server.js

Open http://localhost:3000. Without `STRIPE_SECRET_KEY` the site works but the checkout button is disabled.

## What's in it
- Home, Shop (categories, sub-categories, search, sort), Product pages (size/colour/thickness options,
  photo gallery, stock status), Cart, Stripe Checkout, Order-confirmed page, About, Contact + Get a Quote.
- `data/catalog.json` – the full product catalogue (47 products, 746 variants) imported from the live Shopify store.
- `public/img/products/` – product photos downloaded from the live store.

## Updating products
Re-import everything from the live Shopify store (prices, stock, new products, photos):

    python3 scripts/import_shopify.py

Category list/order lives at the top of that script.

## Pay in person
Customers can choose "Order now, pay in person" in the cart. The order is created in Stripe as an
unpaid invoice (Stripe Dashboard → Invoices) with the customer's name, phone, email, pick-up/delivery
choice and notes. When they pay at the counter, open the invoice and click **Mark as paid** (paid outside Stripe).
The Stripe key needs **Customers: Write** and **Invoices: Write** for this.

## Checkout rules
- Prices are always taken from `data/catalog.json` on the server; the browser can't change what is charged.
- Sold-out variants and "price on request" ($0) variants can't be checked out; $0 items show "Request a quote".
- Pick-up / delivery options and fees: `SHIPPING_OPTIONS` in `server.js` (delivery fee is a placeholder).

## Still to do
- Confirm delivery pricing.
- "10% off automatically applied at checkout" offers from Shopify are not applied yet (Stripe coupons/promotion codes).
- Quote/contact forms open the customer's email app; switch to a form/email service once hosting is chosen
  (the Shopify quote form also allowed file uploads).
- Order notifications to staff (Stripe webhook → email).
