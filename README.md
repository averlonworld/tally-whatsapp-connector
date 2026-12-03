# Tally WhatsApp Connector

Use **your own WhatsApp number inside Tally**. Scan a QR code once. After that you can send invoices, orders, ledger statements, payment reminders, Balance Sheets and P&L reports from Tally to customers and suppliers in one click. Each document includes a payment link and UPI QR code, replies come into a shared team inbox, and every message is charged to a prepaid wallet.

```
┌──────────────┐  Alt+W / Alt+R   ┌────────────────────────────┐  linked device  ┌──────────┐
│  TallyPrime  │ ──(TDL add-on)──▶│  Connector (Node.js)       │ ──────────────▶ │ WhatsApp │
│  XML :9000   │ ◀── live data ── │  PDF · UPI QR · Templates  │ ◀── replies ─── │ (yours)  │
└──────────────┘                  │  Inbox · Automation · Wallet│                 └──────────┘
                                  └────────────────────────────┘
```

## What it does

### Inside Tally (TDL add-on)
| Where in Tally | Key | Action |
|---|---|---|
| Any voucher (Sales, Sales Order, Purchase Order, Receipt, Credit Note…) | **Alt+W** | Send the voucher as a PDF with a payment link |
| Ledger statement (Display → Account Books → Ledger) | **Alt+W** / **Alt+R** | Send the statement / a payment reminder |
| Ledger Outstandings | **Alt+R** | Send a payment reminder with the list of pending bills |
| Bills Receivable, Group Outstandings | **Alt+W** | Open the bulk reminders screen |
| Balance Sheet, Profit & Loss | **Alt+W** | Send the report |
| Ledger master | **Alt+W** | Open the WhatsApp chat with that party |
| Gateway of Tally | menu | **WhatsApp Inbox**, **WhatsApp Outstanding** |

A pop-up opens with the party's number already filled in from the ledger, the message from your template, and a WhatsApp-style preview. Click **Send**.

### Dashboard
- **Home:** setup checklist, today's numbers, WhatsApp QR, Tally status, quick actions and recent activity.
- **Send from Tally**
  - *Invoices & Orders:* filter by voucher type and period, see which ones were already sent (✓ / ✓✓ / read), preview the PDF, and send one or many in bulk.
  - *Outstanding & Reminders:* total, overdue and 30+ days receivables; ageing per party; when each party was last reminded; add missing numbers; send reminders in bulk.
  - *Ledger Statements:* customers or suppliers, any date range, sent in bulk.
  - *Financial Reports:* Balance Sheet and P&L, for your CA, partners or bank.
- **Inbox:** shared team inbox with assign/close, quick replies, and "send from Tally" right inside the chat. A **customer panel** shows the party's Tally balance, pending bills and recent vouchers, with one-click Statement / Remind / Send-voucher buttons. Chats are matched to ledgers automatically by phone number.
- **Sent History:** every message with live delivery status, filters, and **Resend** (the document is regenerated with the latest Tally data).
- **Automation**
  - **Auto-send new invoices:** checks Tally every N minutes and sends newly saved vouchers of the types you choose.
  - **Thank-you on payment:** when a Receipt is entered, the party gets a confirmation.
  - **Automatic payment reminders:** a daily run at your chosen time, every N days, above a minimum amount, with an optional statement PDF.
- **Wallet:** balance, approximate number of documents left, 30-day spend chart, recharge and transaction history. Sending stops when the balance runs out, and you get a low-balance alert.
- **Team:** admin and agent roles, workload per user, enable/disable users, change passwords.
- **Settings:** business profile with logo, address, GSTIN, UPI ID and bank details (printed on PDFs); **editable message templates** with variables and a live preview; quick replies; Tally connection with a test button; pricing.
- Dark mode, phone layout, and the add-on downloads ready-configured.

## Quick start (Windows)

1. Install **Node.js LTS** from https://nodejs.org.
2. Download or clone this repository and double-click **`start-windows.bat`**. It installs everything on first run and opens the dashboard.
3. Sign in with `admin@local` / `admin123`, then change the password under **Team**.
4. Follow the **Get started** checklist on the Home page:
   - Scan the QR code: WhatsApp → *Settings → Linked devices → Link a device*.
   - Add your business details and UPI ID (**Settings**).
   - Recharge the wallet.
   - In TallyPrime: **F1 → Settings → Connectivity** → TallyPrime acts as **Both**, port **9000**.
   - Install the add-on: **Settings → Tally connection → Download & install add-on**, then load it in *F1 → TDLs & Add-ons → Manage Local TDLs*.
5. Open any sales invoice in Tally and press **Alt+W**.

> Tip: fill in **Mobile No.** (with country code, e.g. `919876543210`) in party ledgers. If a number is missing, type it once in the send window and it is remembered.

### Try it without Tally or a phone
```bash
npm install
npm run mock
```
`npm run mock` uses sample Tally data and a simulated WhatsApp (messages are "delivered" and "read" automatically), so you can explore every screen.

### Linux / macOS
```bash
npm install
cp .env.example .env
npm start
```

## Configuration

Most settings are edited in the dashboard (**Settings**). `.env` holds startup options:

| Variable | Description |
|---|---|
| `PORT` | Connector port (default 3500). The downloaded add-on uses this port automatically. |
| `JWT_SECRET` | Change this to a long random string |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First admin account, created on the first run |
| `TALLY_URL`, `TALLY_COMPANY` | Defaults for the Tally connection (editable in Settings) |
| `TALLY_MOCK`, `WA_MOCK` | `true` = demo data / simulated WhatsApp |
| `RAZORPAY_KEY_ID/SECRET` | Optional Razorpay payment links in addition to UPI |
| `BUSINESS_*`, `COST_*` | Initial defaults (editable in Settings) |

## Project structure
```
src/
  server.js       Express + Socket.io, Tally entry points (/tally/send, /tally/chat), add-on download
  api.js          REST API
  whatsapp.js     Linked-device WhatsApp session (Baileys): QR, send, receive, delivery receipts, demo mode
  tally.js        Tally XML client: vouchers, ledgers, bills, outstanding, statements, BS, P&L
  share.js        Builds a document (PDF + payment + template) and sends it
  automation.js   Auto-send, receipt thanks, scheduled reminders
  settings.js     Dashboard-editable settings & default templates
  pdf.js          Invoice / statement / report PDFs (logo, bank details, UPI QR)
  payments.js     UPI links, QR codes, Razorpay links
  wallet.js       Balance, debits, recharge, usage
  inbox.js        Contacts, conversations, messages, notifications
  db.js           SQLite schema & migrations (data/connector.db)
public/           Dashboard (index.html, app.js, styles.css) and send.html (the Tally pop-up)
tdl/              TallyPrime add-on
start-windows.bat One-click start for Windows
```

## API (all endpoints except login need `Authorization: Bearer <token>`)
- `POST /api/auth/login`
- `GET /api/tally/status|vouchers|outstanding|parties|voucher`
- `GET /api/documents/draft|preview` · `POST /api/share` · `POST /api/share/bulk`
  - `docType`: `voucher` | `ledger` | `reminder` | `balance-sheet` | `profit-loss`
- `GET /api/conversations` · `GET /api/conversations/:id/messages|profile` · `POST /api/conversations/:id/assign|status|link` · `POST /api/messages/send`
- `GET /api/history` · `POST /api/history/:id/resend`
- `GET /api/settings` · `PUT /api/settings/:key` (business, tally, pricing, templates, quickReplies, automation)
- `GET /api/automation/status` · `POST /api/automation/poll|reminders`
- `GET /api/wallet` · `POST /api/wallet/recharge` · `GET/POST/PATCH /api/users` · `GET /api/stats` · `GET /api/notifications`

## Notes
- This uses WhatsApp's multi-device (linked device) protocol with your normal WhatsApp or WhatsApp Business number. It is meant for genuine communication with your own customers. Bulk sends are paced automatically; avoid unsolicited mass messaging, which can get a number banned.
- The wallet is an internal prepaid ledger for tracking and controlling messaging spend.
- Everything is stored locally in `data/` (database + WhatsApp session). Back it up and keep it private.

## License
MIT
