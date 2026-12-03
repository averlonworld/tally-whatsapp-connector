# Tally WhatsApp Connector

Use **your own WhatsApp number inside Tally**. Link it once, then send invoices, orders, ledger statements, payment reminders, Balance Sheets and P&L reports to customers and suppliers **without leaving Tally**. Each document includes a payment link and UPI QR code, replies show up in Tally and in a shared team inbox, and every message is charged to a prepaid wallet.

```
┌───────────────────────────┐   HTTP XML (in background)   ┌────────────────────────────┐  linked device  ┌──────────┐
│  TallyPrime + TDL add-on  │ ───────────────────────────▶ │  Connector (runs in the    │ ──────────────▶ │ WhatsApp │
│  Alt+W · Gateway>WhatsApp │ ◀── result in Tally dialogs ─ │  background on the same PC)│ ◀── replies ─── │ (yours)  │
│  XML server :9000         │ ◀────── reads vouchers ───── │  PDF · UPI QR · Automation │                 └──────────┘
└───────────────────────────┘                               └────────────────────────────┘
```

## What it does

### Inside Tally: no browser, no switching windows
The TDL add-on calls the connector in the background and shows everything in Tally's own confirmation boxes, message boxes, forms and reports.

| Where in Tally | Key | What happens (all inside Tally) |
|---|---|---|
| Any voucher (Sales, Sales Order, Purchase Order, Receipt, Credit/Debit Note…) | **Alt+W** | Tally asks *"Send Sales INV-101 (Rs. 49,560) to Sharma Traders on WhatsApp (+91…)? Cost Rs. 0.25"*. On **Yes**, the PDF with payment link and UPI QR is sent, and Tally confirms *"Sent… wallet balance Rs. …"* |
| Ledger Vouchers (statement), Ledger master, Ledger Outstandings | **Alt+W** | Send the ledger statement for the current period |
| | **Ctrl+Alt+W** | Send a payment reminder (outstanding amount, overdue bills, payment link) |
| Group Outstandings, Bills Receivable | **Ctrl+Alt+W** | Reminder to the selected party |
| Balance Sheet, Profit & Loss | **Alt+W** | A Tally form opens: choose a party from the list or type a number, then accept to send |
| **Gateway of Tally → W: WhatsApp** | | WhatsApp status, linked number, wallet balance, today's count, unread replies, automation status, plus buttons: |
| | Alt+L | **Link WhatsApp**: enter your number and get an 8-character code to type into WhatsApp on the phone. No QR or browser needed. |
| | Alt+O | **Outstanding & Reminders** report: party, number, bills, days overdue, amount, last reminder. **Alt+W** reminds the selected party, Alt+S sends a statement, Alt+E reminds everyone overdue. |
| | Alt+M | **Messages**: customer replies and sent messages with delivery status |
| | Alt+G | **Sent Log**: every document/message with status (Sent / Delivered / Read / Failed) and cost |
| | Alt+N | **New Message**: pick a party, type a message, send |
| | Alt+B / Alt+P | Send Balance Sheet / Profit & Loss |

Party numbers come from the **Mobile No.** in the ledger. If it's missing, Tally tells you to add it in the ledger. Messages use your templates (editable in the dashboard). If the voucher hasn't been saved yet, Tally asks you to save first.

### Dashboard (optional, for owners & teams)
The browser dashboard is for setup and team work. Day-to-day sending happens in Tally.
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
2. Download or clone this repository and double-click **`start-windows.bat`**. It installs everything on first run and keeps the connector running in the background window. Leave that window open, or minimise it.
3. In TallyPrime: **F1 (Help) → Settings → Connectivity → Client/Server configuration** → TallyPrime acts as **Both**, port **9000**.
4. Load the add-on: **F1 (Help) → TDLs & Add-ons → Manage Local TDLs** → *Load TDL files on startup* = **Yes** → *List of TDL files* = full path of `tdl\WhatsAppConnector.tdl`. If you changed the port, use the copy from **Settings → Tally connection → Download add-on** in the dashboard instead.
5. In Tally: **Gateway of Tally → W: WhatsApp → Alt+L Link WhatsApp**. Enter your number and type the code into WhatsApp on your phone (*Linked devices → Link a device → Link with phone number instead*).
6. One-time setup in the dashboard (http://localhost:3500, login `admin@local` / `admin123`): business name, GSTIN, UPI ID and logo, and a wallet recharge. Change the admin password under **Team**.
7. Open any saved sales invoice in Tally and press **Alt+W**.

> Tip: fill in **Mobile No.** (with country code, e.g. `919876543210`) in party ledgers. That's where the add-on finds the WhatsApp number.

**Tally on a different PC from the connector?** Set `TDL_KEY=<secret>` in `.env`, change `WACBase` in the TDL to the connector PC's address (e.g. `http://192.168.1.10:3500/tdl`), and set `WACKey : "&key=<secret>"`.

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
  tdl.js          Bridge for the Tally add-on: XML endpoints called from inside Tally (localhost only)
  api.js          REST API for the dashboard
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
