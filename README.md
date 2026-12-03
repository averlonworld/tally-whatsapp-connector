# Tally WhatsApp Connector

Use **your own WhatsApp number inside Tally**. Scan a QR code once, and you can send invoices, orders, ledger statements, balance sheets and P&L reports from Tally to customers and suppliers. Payment links and UPI QR codes go in each document, replies land in a shared team inbox, and every message is charged to a prepaid wallet.

```
┌──────────────┐  Alt+W button   ┌──────────────────────────┐  linked device  ┌──────────┐
│  TallyPrime  │ ──(TDL add-on)─▶│  Connector (Node.js)     │ ──────────────▶ │ WhatsApp │
│  XML :9000   │ ◀──XML export── │  PDF + UPI QR + Inbox    │ ◀── replies ─── │ (yours)  │
└──────────────┘                 │  Wallet + Team (SQLite)  │                 └──────────┘
                                 └──────────────────────────┘
```

## Features

| Feature | What it does |
|---|---|
| **Scan & connect** | Link your WhatsApp as a linked device by scanning a QR code. No Meta Business API approval needed. The session survives restarts. |
| **Direct document sharing** | Sales invoices, sales orders, purchase orders, purchase, credit and debit notes, receipts, ledger statements, Balance Sheet, Profit & Loss. The connector builds a PDF from live Tally data and sends it with a message. |
| **From inside Tally** | The TDL add-on adds a **WhatsApp (Alt+W)** button to voucher, ledger, Balance Sheet and P&L screens, plus a *WhatsApp Inbox* item on the Gateway of Tally. |
| **Payment links & QR** | A UPI `upi://pay` link and a QR code go into each invoice or outstanding-ledger PDF. If you add Razorpay keys, a Razorpay payment link is added too. |
| **Shared inbox** | Customer replies arrive in real time over WebSockets. You can search, filter (mine, unassigned, open, closed), reply, close or reopen chats, and send a ledger statement from the chat. |
| **Team management** | Admin and agent roles, user creation, enable/disable, password reset, chat assignment with a notification to the assignee, and per-user workload numbers. |
| **Delivery tracking** | Each message shows 🕓 pending, ✓ sent, ✓✓ delivered, blue ✓✓ read or ⚠ failed, and updates live. |
| **Wallet & usage** | Per-message pricing (text vs document) is debited on every send. Sending is blocked when the balance is too low, and a low-balance alert fires. Admins can recharge; the page shows 30-day spend and full transaction history. |
| **Bulk send** | `POST /api/share/bulk` sends many documents in one call, for example month-end ledger statements. |

## Quick start

Requirements: Windows PC with TallyPrime (or ERP 9) and **Node.js 18+**.

```bash
git clone <this repo> && cd tally-whatsapp-connector
npm install
copy .env.example .env      # Linux/mac: cp .env.example .env  → edit business name, UPI ID, etc.
npm start                   # or: npm run mock  (demo with sample data, no Tally required)
```

1. Open **http://localhost:3500** and log in with the default `admin@local` / `admin123`. Change it in `.env` before the first run.
2. On the **Dashboard**, scan the QR code with WhatsApp: *Settings → Linked devices → Link a device*.
3. Go to **Wallet** and recharge (for example ₹500).
4. **Enable the Tally XML server**: TallyPrime → *F1 Help → Settings → Connectivity → Client/Server configuration* → TallyPrime acts as **Both**, Port **9000**.
5. **Load the TDL**: *F1 Help → TDLs & Add-ons → Manage Local TDLs* → Load TDL on startup **Yes** → path to `tdl/WhatsAppConnector.tdl`.
6. Open any sales invoice in Tally and press **Alt+W**. A send window opens with the customer's mobile number (taken from the ledger's *Mobile No.*), a message and the PDF. Click **Send**.

> Tip: fill in **Mobile number** (with country code, e.g. `919876543210`) in each party ledger in Tally. A 10-digit number is assumed to be Indian (+91).

## Configuration (`.env`)

| Variable | Description |
|---|---|
| `PORT` | Connector port (default 3500, must match `WACBaseURL` in the TDL) |
| `TALLY_URL`, `TALLY_COMPANY` | Tally XML endpoint and company name (blank = the active company) |
| `TALLY_MOCK` | `true` = use built-in demo data |
| `BUSINESS_NAME`, `BUSINESS_GSTIN` | Printed on PDFs |
| `BUSINESS_UPI_ID`, `BUSINESS_UPI_NAME` | Used for UPI links and QR codes |
| `RAZORPAY_KEY_ID/SECRET` | Optional Razorpay payment links |
| `COST_TEXT`, `COST_DOCUMENT`, `LOW_BALANCE_ALERT` | Wallet pricing (₹) |

## Project structure

```
src/
  server.js      Express + Socket.io bootstrap
  api.js         REST API (auth, tally, share, inbox, wallet, team, notifications)
  whatsapp.js    WhatsApp linked-device session (Baileys): QR, send, receive, delivery receipts
  tally.js       Tally XML-over-HTTP client (vouchers, ledgers, statements, BS, P&L)
  tally-mock.js  Demo data
  share.js       Builds a document (PDF + payment) and sends it
  pdf.js         Invoice / ledger / Balance Sheet / P&L PDF templates
  payments.js    UPI deep links, QR codes, Razorpay links
  wallet.js      Balance, debits, recharge, usage analytics
  inbox.js       Contacts, conversations, messages, notifications, realtime events
  db.js          SQLite schema (data/connector.db)
public/          Dashboard (Dashboard, Share Documents, Inbox, Wallet, Team, Notifications) + send.html for Tally
tdl/             TallyPrime add-on (Alt+W buttons)
```

## API overview

All endpoints except login need `Authorization: Bearer <token>`.

- `POST /api/auth/login` `{email,password}`
- `GET /api/wa/state` · `POST /api/wa/logout`
- `GET /api/tally/status|ledgers|vouchers?type=&from=&to=|voucher?number=`
- `GET /api/documents/preview?docType=voucher&number=INV-101` → PDF
- `POST /api/share` `{docType: voucher|ledger|balance-sheet|profit-loss, number?, ledger?, from?, to?, phone?, message?, includePayment?}`
- `POST /api/share/bulk` `{items:[...]}`
- `GET /api/conversations?filter=all|mine|unassigned&status=open|closed|all` · `GET /api/conversations/:id/messages`
- `POST /api/conversations/:id/assign` `{userId}` · `POST /api/conversations/:id/status` `{status}`
- `POST /api/messages/send` `{conversationId|phone, text}`
- `GET /api/wallet` · `POST /api/wallet/recharge` `{amount, note}` (admin)
- `GET/POST/PATCH /api/users` (admin) · `GET /api/notifications` · `GET /api/stats`

## Notes

- WhatsApp is linked through the multi-device protocol (WhatsApp Web), so it uses **your normal WhatsApp or WhatsApp Business app number**. Use it for genuine customer communication only. Bulk unsolicited messaging can get a number banned by WhatsApp.
- The wallet is an internal prepaid ledger for tracking and controlling messaging cost per business or team. Connect a payment gateway to `POST /api/wallet/recharge` for self-serve top-ups.
- Data is stored locally in `data/`: the SQLite database and the WhatsApp session. Back it up and keep it private.

## License
MIT
