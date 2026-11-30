# Testing checklist

## 1. Run the store and admin pages on your computer
From the project folder run `python3 -m http.server 8080`, then open:
- Store: http://localhost:8080/public/
- Admin pages: http://localhost:8080/windows-admin/app/ (demo PIN 1234)
Both open on the same address, so in one browser they share demo data.

## 2. Walk through
1. Store: create an account (sample GST number that passes the check: 22AAAAA0000A1Z5), add items, check out with shipping and billing addresses, and note the order ID.
2. Store: Support, raise a ticket and track it. Account, send a bulk enquiry.
3. Admin: the dashboard should show the order, ticket and enquiry.
4. Admin, Products: set bulk and purchase prices. Bulk and customers: approve the enquiry.
5. Store: place a second order. Admin, Billing: the invoice should use the bulk rate with CGST and SGST. Record a payment.
6. Admin: check Ledger, Tax, Analytics, Stock, Offers and posters, and reply to the ticket.

## 3. Windows app
`cd windows-admin`, `npm install`, `npm start`. The Windows app keeps its own data, so it will not show orders from the browser until the database is connected.

## 4. Phone install (needs the hosted https store address)
- Android: browser menu, Install app.
- iPhone: Safari, Share, Add to Home Screen.

## 5. Cloudflare API (after deploying the backend)
Replace WORKER and TOKEN.
```
curl https://WORKER/api/store
curl https://WORKER/api/admin/all                                   # expect 403 Not allowed
curl https://WORKER/api/admin/all -H 'authorization: Bearer TOKEN'  # expect JSON data
```
