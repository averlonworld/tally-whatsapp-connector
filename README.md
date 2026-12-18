# Tally WhatsApp Connector

Use **your own WhatsApp number inside Tally**. Link it once, then send invoices, orders, ledger statements, payment reminders, Balance Sheets and P&L reports to customers and suppliers **without leaving Tally**. Each document includes a payment link and UPI QR code, replies show up in Tally and in a shared team inbox. Billing is a **subscription through [Licentic](https://dashboard.licentic.org)** (or a prepaid wallet when subscriptions are not set up).

```
┌───────────────────────────┐   HTTP XML (in background)   ┌────────────────────────────┐  linked device  ┌──────────┐
│  TallyPrime + TDL add-on  │ ───────────────────────────▶ │  Connector (runs in the    │ ──────────────▶ │ WhatsApp │
│  Alt+W · Gateway>WhatsApp │ ◀── result in Tally dialogs ─ │  background on the same PC)│ ◀── replies ─── │ (yours)  │
│  XML server :9000         │ ◀────── reads vouchers ───── │  PDF · UPI QR · Automation │                 └──────────┘
└───────────────────────────┘                               └────────────────────────────┘
```

## What it does

### Inside Tally: no browser, no switching windows
The TDL add-on puts WhatsApp at the points in your daily Tally work where you need it. Tally asks for confirmation in its own dialog; the connector replies instantly and sends in the background, so **Tally never waits or freezes** and you keep working. Delivery status appears in the Sent Log.

**Day-to-day workflow**

| When you… | WhatsApp in Tally |
|---|---|
| **Save a Sales invoice or a Receipt** | Tally asks right away: *"Saved. Send Sales No. INV-101 to Sharma Traders (9198…) on WhatsApp now?"* Yes sends the PDF with a payment link and UPI QR (for receipts, a payment confirmation). Choose per voucher type in **Alter → Voucher Type → WhatsApp: ask to send after saving** (Yes / No); types never set there follow **F12 Settings**. With *No* Tally does not ask, and **Alt+W** still sends the voucher whenever you want. |
| Send a **Quotation, Proforma or Delivery Note** | Same as any voucher (Alt+W, or the question after saving). Voucher types named *Quotation* / *Proforma* get a QUOTATION / PROFORMA INVOICE heading and their own message template (no payment link on quotations). Delivery Notes show the **E-Way Bill no., date, validity, vehicle, transporter and LR / doc. no.** in a box on the PDF and a 🚚 line in the message, when they are filled in Tally. |
| Are in **any voucher**, or on a voucher in the **Day Book** | **Alt+W** sends that voucher (invoice, sales/purchase order, receipt, credit/debit note…) |
| Look at a **Ledger statement** (Display → Account Books → Ledger) | **Ctrl+Alt+S** sends the statement for the period on screen, **Ctrl+Alt+W** sends a payment reminder with pending bills, **Alt+W** sends the highlighted voucher (Tally keeps Alt+W for its own GST Portal View here, so the statement uses Ctrl+Alt+S) |
| Open a **Ledger master** (Alter → Ledger) | **Alt+W** sends the statement, **Ctrl+Alt+W** sends a payment reminder |
| Chase payments by **ageing slab** | **Gateway of Tally → W: WhatsApp → F4 Receivables & Ageing**: every debtor's outstanding split into slabs by days overdue (default *Not due · 1-15 · 16-30 · 31-60 · Over 60 days*; due date = bill date + credit period), with totals. **Alt+W** reminds the selected party, **Alt+S** sends a statement, **F7** asks *"bills overdue more than N days"* and reminds just those parties, each with only their own bills. Slabs are set in F12 or dashboard → Automation (1 to 3 limits, e.g. 15, 30, 60). The dashboard's **Outstanding & Reminders** shows the same slabs as columns and clickable boxes (filter, select all, send reminders in bulk). Reminders list each bill with its **due date and days overdue**, and attach a formal **Reminder letter** PDF (bills, due dates, days overdue, ageing summary, UPI QR) or, if you prefer, the ledger statement. |
| Get **balances confirmed** (Confirmation of Accounts) | **Gateway → W: WhatsApp → C: Confirm Balances** (Alt+C): one party, or every customer / supplier with a balance, for the period on screen (change it with F2 / Alt+F2). Each party gets a formal *Confirmation of Accounts* PDF: balance as on the period end (opening, debits, credits, closing, who owes whom), a reply slip to sign, and the ledger account. The message asks them to reply *Confirmed* or send their statement. On a ledger statement, **Ctrl+Alt+C** sends it for that party. In the dashboard: **Send from Tally → Ledger statements → Send as: Confirmation of accounts** (single or bulk). Edit the message in **Templates → Confirmation of accounts**. |
| Send to **parties you pick** | **Gateway → W: WhatsApp → Alt+T Pick Parties**: every customer and supplier with mobile no. and balance. **Spacebar** (or Enter) ticks a party (*Yes* in the Send column), **Alt+A** ticks all with a mobile no., **Alt+U** clears. Then **Alt+W** payment reminder, **Alt+S** ledger statement or **Alt+C** confirmation of accounts to every ticked party: one question, sent one by one in the background. |
| Send to **more than one number** | After *Send?*, Tally asks *"Send only to the number in Tally? (No = also send to other WhatsApp numbers)"*. No opens a form for extra numbers (comma separated) with *Always send this party's documents to these numbers too*. Same in the dashboard's Send dialog (**Also send to**). Turn the question off in **F12 Settings**. |
| Send the **whole day's vouchers at once** | **Gateway → W: WhatsApp → F9 Send Today's Vouchers** queues every voucher of Tally's current date that was not sent yet (types chosen in dashboard → Automation) to parties with a mobile number. Or let it run daily at a fixed time (e.g. 5 PM): dashboard → **Automation → Send the day's vouchers at a fixed time**. The dashboard's **Send from Tally → Invoices** also lists **all voucher types** with select-all + one Send. |
| Stay within safe sending limits | Each WhatsApp number follows **Meta's WhatsApp Business messaging limits**: it may message a limited number of **new people per 24 hours**: **250** at first, then **2,000**, **10,000** and **100,000**. Customers who wrote in the last 24 hours, people already messaged that day and groups do not count. Moving up needs a good record, as with Meta: 2,000 people reached in 30 days for the first step, then half the current limit used in 7 days, always with **high quality** (few undelivered messages, few STOP replies), one step a day at most. Low quality pauses that number's campaigns, and 7 days of low quality lowers the limit one step. On top of that, messages go out one by one with a pause (default 4 sec) and max 60 per hour. The admin can set a lower daily cap and **switch campaigns off** entirely (dashboard → Automation → **Sending limits**, which shows each number's level, today's use and quality). When a limit is reached Tally shows *"Daily/Hourly WhatsApp limit reached…"* and queued messages continue automatically later. |
| Work with **several companies** | One WhatsApp number serves every company open in Tally. Each request carries the company, so messages and PDFs show that company's name automatically and the Sent Log is per company. Choose where WhatsApp works: dashboard → **Settings → Companies** (*All companies* or *Only ticked companies*), or inside Tally **W: WhatsApp → F12 → Use WhatsApp in this company**. Where it is off the add-on stays quiet after saving, and Alt+W explains why. Per company you can also set the name on messages/PDFs, GSTIN, UPI ID, and switch auto-send, reminders and the daily send on or off (*As main* = the Automation page). Automation runs for each open company that has WhatsApp on. |
| Make invoices look like **your brand** | Dashboard → **Settings → Invoice design**: Modern / Classic / Compact (Tally-like) style, brand colour, title, copy label, which blocks to show (logo, party address & GSTIN, **HSN/SAC** from Tally items, qty & rate, amount in words, narration, UPI QR, signature), terms & conditions and a signature/stamp image, with a **live preview** (sample invoice or any Tally voucher number). Statements and reports use the same header and colour. *Tally's own print format* (experimental): when you send from inside a voucher or right after saving, Tally shows its Export screen; press **E: Export** and Tally's own invoice print is sent as the PDF (a copy also stays in Tally's export folder; Tally asks *Overwrite?* when the same voucher was exported before). **Beta:** F12 > *Skip Tally's Export screen on Alt+W* exports Tally's print without that screen (Alt+W inside a saved voucher only), so Alt+W then Ctrl+A sends it, or Alt+W alone with *Show the Send on WhatsApp screen* set to No. It is off by default and not yet tried on every TallyPrime release: skipping the screen used to close TallyPrime 7.1, so try it on one invoice first. |
| **Preview** reports before sending | Dashboard → Send from Tally → Financial reports → **Preview** shows the PDF fresh from Tally in a window with **Send on WhatsApp**. In Tally, the Balance Sheet / P&L send forms have **Alt+V Preview PDF** (opens in the browser). |
| Get a **daily business summary** | Dashboard → Automation → **Daily business summary to you**: every evening one WhatsApp to you/partners with the day's sales, receipts, payments, money to receive and overdue parties (per company). *See today's summary* shows it first. |
| Send **monthly statements** | Dashboard → Automation → **Monthly statements to parties**: on the chosen day, last month's statement PDF to every customer with a balance, within the sending limits. |
| Pay by **subscription** | Dashboard → **Subscription**: sign in with your Licentic customer account, see plan, end date and days left, and buy or renew the plan: **₹2,400 + GST per WhatsApp number per year, the admin included; as many extra users as needed at ₹500 + GST each per year, on any number of WhatsApp numbers** (the plan price is set in Licentic; secure Licentic checkout with the number of WhatsApp numbers, GST invoice by email). A *user* is anyone who signs in to the dashboard (admin or team member). The page shows WhatsApp numbers *paid* and *set up*, and users *paid* (the admin plus the users bought) and *active*. Users don't depend on the WhatsApp numbers. Example: 1 WhatsApp number with the *Users* add-on at 4 (admin + 3 bought) lets 4 people sign in. 3 WhatsApp numbers with no users bought lets only the admin sign in. The admin buys users and numbers inside the dashboard (Team → **Buy more users**, Subscription → **Add users / Add WhatsApp numbers**): Licentic's prices for the days left, paid with Razorpay on the page. **Add users** and **Add WhatsApp numbers** open the licence in the Licentic portal (*Add more*): the admin signs in there, chooses how many, and pays online, priced for the days left on the plan; Licentic raises the licence's limits by itself (`user-limit` for WhatsApp numbers, the plan add-on `dashboard-users` for users) and **Check again** picks them up. No request to the seller is needed. In Licentic the plan has the add-on *Users* (code `dashboard-users`, ₹500 per term, 1 included). Renewal is done in the Licentic portal (*Renew*: users and numbers carry over and are both charged). The licence owner first, then admins, then the oldest members, take the paid user places: a member beyond them cannot sign in (Team shows *Not in plan*), and no member can be added or re-enabled beyond them. The main number and the numbers added first use the paid number places; any number beyond them is paused ("add numbers to your plan") until more are bought or a number is removed. There is no free plan. When the plan ends, WhatsApp is **paused**: nothing is sent, Tally and the dashboard say *buy or renew a plan*, and queued documents wait. After paying press **Check again**: WhatsApp turns back on by itself (no new QR scan) and the queue goes out. You get a warning 7 days before the end. In Tally the WhatsApp screen shows the plan and days left. |
| Get **support** | Dashboard → **Support**: raise a ticket (technical problem, bug, billing, feature request, demo…). It goes straight to the support team's Licentic inbox with optional system details (WhatsApp and Tally status, plan, recent failures; no customer data). Tickets written offline are kept and can be sent again with **Retry**. When signed in to Licentic, each ticket shows its help desk number, status (*Waiting for your reply*, *Resolved*…) and the whole conversation; support's answers raise a notification and you can reply from the connector. |
| Clean up master data | **Alt+U Parties without Mobile No.** lists debtors and creditors who can't receive WhatsApp yet |
| Send reports to your CA, partner or bank | **Alt+B / F8** opens a Tally form to pick a party (list of ledgers with Mobile No.) or type a number |
| Talk to a customer | **Alt+N New Message**; **F5 Messages** shows replies and what you sent |
| Check what went out | **F6 Sent Log**: Sending… / Sent / Delivered / Read / **FAILED (with the reason)**, cost, and source (from Tally / automatic / dashboard) |
| Set up | **Alt+L Link WhatsApp**: enter your number and get a code to type into WhatsApp. No QR, no browser. The WhatsApp screen also shows linked number, plan, Tally company, sent today, new replies, queue, failures, last send and automation status. |

**Made for Tally users**
- **F12 Settings inside Tally** (Gateway → W: WhatsApp → F12): Yes/No options in a normal Tally configuration screen, remembered after restart. No file editing:
  - Ask for confirmation before sending (*No* = one-key sending; after saving a voucher it is then sent automatically)
  - Show a message after sending
  - Include payment link & UPI QR · Attach statement PDF with reminders
  - Offer to send after saving (default for each kind): Sales, Receipt, Purchase, Payment, Credit/Debit Note, Sales/Purchase Order, Delivery Note · Tip when the party has no Mobile No.
  - Connector computer, port and access key, with an automatic connection test when you save
- **Per voucher type:** Gateway → Alter → Voucher Type → any type → bottom line **WhatsApp: ask to send after saving: Yes / No** (shows the F12 default until you save the type). *Yes*: after saving a voucher of that type Tally asks *"Send it on WhatsApp?"*. *No*: no question; send it by hand any time with **Alt+W**. Works for your own voucher types too (e.g. a second Sales type, Quotation).
- **No accidental double sends:** *"Sales INV-101 was already sent to Sharma Traders 2 hour(s) ago - Read. Send again?"* The same applies to statements and reminders, and to anything still being sent.
- **Problems caught before you press Yes:** WhatsApp not linked, no active plan, connector not running, party without Mobile No. Each message says exactly what to do.
- **The question shows what will be sent:** voucher type, number, amount, party and WhatsApp number (ledger balance for statements and reminders).
- **Alt+H Shortcuts** screen in Tally with every key and troubleshooting tips; **Alt+D** (on the WhatsApp screen) or **Ctrl+Alt+D: WA Connector** (on the Gateway, in vouchers, the Day Book and ledgers) opens the dashboard for subscription, support, templates, team and automation.
- **Invoice PDF format** can be chosen in the dashboard (Settings > Invoice design) or in Tally (F12 > *Invoice PDF in Tally's own print format*): the connector's design, or Tally's own print (used from inside a voucher and after saving; Day Book, F9 and automatic sends use the connector design). F12 > *Skip Tally's Export screen on Alt+W* (beta, off by default) leaves out Tally's Export screen and its *Overwrite?* question for Alt+W inside a saved voucher; after saving, the Export screen is still shown.

Optional **`WhatsAppConnector-Extras.tdl`** adds the same keys to more screens: Ledger Outstandings (Ctrl+Alt+S statement, Ctrl+Alt+W reminder), Group Outstandings (Ctrl+Alt+W opens a small form to choose the party) and Balance Sheet / Profit & Loss (Alt+W). Sales invoices in Item Invoice mode are already covered by the main file. Bills Receivable has no key (TallyPrime 7 has no screen definition to extend); use F4 Receivables on the WhatsApp screen. Tested on TallyPrime 7.1; screen names can differ between Tally releases. If Tally shows an error for this file, remove it; the main file keeps working.

Party numbers come from the ledger's **Mobile No.** If it's missing, Tally tells you to add it. Messages use your templates (editable in the dashboard).

### Dashboard (optional, for owners & teams)
The browser dashboard is for setup and team work. Day-to-day sending happens in Tally.
- **Home:** setup checklist, today's numbers, WhatsApp QR, Tally status, quick actions and recent activity.
- **Send from Tally**
  - *Invoices & Orders:* filter by voucher type and period, see which ones were already sent (✓ / ✓✓ / read), preview the PDF, and send one or many in bulk.
  - *Outstanding & Reminders:* total, overdue and 30+ days receivables; ageing per party; when each party was last reminded; add missing numbers; send reminders in bulk.
  - *Ledger Statements:* customers or suppliers, any date range, sent in bulk.
  - *Financial Reports:* Balance Sheet and P&L, for your CA, partners or bank.
- **Several WhatsApp numbers** (Settings → WhatsApp numbers): link a **Company number** shared by the team, or a team member's **own WhatsApp**. Every chat on a linked number comes into the Inbox, **groups included** (each message shows who wrote it), along with messages typed on the phone itself and the **whole chat history** the phone shares when the number is linked (every chat and group, all messages; the Inbox shows the newest 500 of a chat, **Load earlier messages** goes back to its start, and **Show more chats** lists older chats). When a Company number is added, the admin ticks the team members who see it (any number of them): they get **All chats** with the **Full WhatsApp history**. The admin chooses per number and per team member: **All chats**, **Unassigned + own chats**, or no access, and what they read: the **Full WhatsApp history** (phone messages and customers' replies included) or **Tally messages only** (documents, statements, reminders and messages sent from Tally, the customer's replies to them, and what they send themselves; messages typed on the phone, other team members' messages and chats without a Tally message stay hidden, and their unread counts, notifications and live updates follow the same rule). Every message in a chat shows who sent it: the team member's name, *from Tally*, *from phone*, *campaign* or *auto*. Messages deleted or edited on WhatsApp stay in the connector, marked as such. **Disconnecting a number deletes its chats from the connector** (Home → *Switch number*, or Settings → WhatsApp numbers → *Disconnect*; the dialog warns first, and the chats stay on the phone), so whoever links a number next does not see the previous person's or company's chats. The same happens by itself when a **different phone number** links in its place (for example after it was logged out from the phone). *Link again* on the same phone keeps the chats. Admins see every number; the owner of an individual number always sees its chats and can link it from their own sign-in. Live updates only reach people allowed to see the chat. Each Tally company sends its documents, automation and reminders from the Company number chosen for it in Settings → Companies (default: the **Main** number, always a Company number); a new chat or a campaign can pick any number. Tally's own WhatsApp screens show Company numbers only, never someone's personal chats. The admin also decides how Tally picks the number (Settings → Companies → *Which number Tally sends from*): **Always the company's number**, or **Choose in Tally when sending**: Tally's Send on WhatsApp screen (Alt+W on a voucher, statements, reminders) then shows **Send from WhatsApp number**, preset to the company's number, with a list of all Company numbers and whether each is connected. Bulk sending from the Tally parties list, Tally reports and New message keep using the company's number. **Tally users send from their own numbers** (Settings → Tally users): the add-on reports the user logged in to Tally, so each Tally user appears in the list by themselves (or the admin types the name); the admin ticks the WhatsApp numbers each may use, Company or someone's own. With the rule on, everything that user sends from Tally (Alt+W, statements, reminders, bulk sends) goes out only from their numbers: one number = nothing to choose, several = Tally's *Send from* list shows only theirs, none = Tally says they cannot send. Tally without user logins (no Security Control) sends no user name and works as before. Chats show which Tally user sent each message.
- **One plan per Tally serial number:** the connector reads TallyPrime's serial number and lists the companies opened under it (Settings → Companies). One plan covers every company of that serial; it is priced per WhatsApp number with one user included; more numbers and users are added to the same licence on request (see Subscription). The first time the plan is active with Tally running it is bound to that serial (kept per licence key, also after signing out to Licentic); on a Tally with another serial it shows "each Tally serial needs its own plan". Educational mode has no serial, so nothing is bound there.
- **Campaigns** (WhatsApp Business style broadcasts on your linked number, or a number you pick): pick the audience by Tally group, chosen parties, balance (e.g. debtors above ₹10,000) or pasted numbers; write the message with variables ({party}, {balance}, {due}, {group}) from a **saved template**, optionally with an image or PDF; see the estimate, launch, pause or cancel; **report** per recipient (sent / delivered / read / failed, CSV download). Messages go out within the sending limits; an admin can switch campaigns off, and a number with low message quality pauses its campaigns. Customers who reply **STOP** are opted out and skipped (START re-subscribes).
- **Inbox:** shared team inbox (filter by WhatsApp number) with assign/close, quick replies and **saved templates**, **labels** (New order, Payment follow-up, Complaint… editable in Settings → Labels, filter the inbox by label), opted-out marker, and "send from Tally" right inside the chat. A **customer panel** shows the party's Tally balance, pending bills and recent vouchers, with one-click Statement / Remind / Send-voucher buttons. Chats are matched to ledgers automatically by phone number.
- **Sent History:** every message with live delivery status, filters, and **Resend** (the document is regenerated with the latest Tally data).
- **Automation**
  - **Auto-send new invoices:** checks Tally every N minutes and sends newly saved vouchers of the types you choose.
  - **Thank-you on payment:** when a Receipt is entered, the party gets a confirmation.
  - **Automatic payment reminders:** a daily run at your chosen time, every N days, above a minimum amount, with an optional statement PDF.
- **Subscription** (when Licentic is set up): plan, validity, plans with checkout links, sign-in, Check again. **Support:** tickets and their history.
- **Team:** admin and agent roles, workload per user, enable/disable users, change passwords. Which WhatsApp numbers each agent sees is set under Settings → WhatsApp numbers → Who can see.
- **Settings:** business profile with logo, address, GSTIN, UPI ID and bank details (printed on PDFs); **editable message templates** with variables and a live preview; quick replies; Tally connection with a test button.
- Dark mode, phone layout, and the add-on downloads ready-configured.

## Quick start (Windows)

1. Install **Node.js LTS** from https://nodejs.org.
2. Download or clone this repository and double-click **`start-windows.bat`**. It installs everything on first run and keeps the connector running in the background window. Leave that window open, or minimise it.
3. In TallyPrime: **F1 (Help) → Settings → Connectivity → Client/Server configuration** → TallyPrime acts as **Both**, port **9000**.
4. Load the add-on: **F1 (Help) → TDLs & Add-ons → Manage Local TDLs** → *Load TDL files on startup* = **Yes** → *List of TDL files* = full path of `tdl\WhatsAppConnector.tcp`, the compiled add-on (optionally also `tdl\WhatsAppConnector-Extras.tdl`, listed after it). TallyPrime 2.0 or later is recommended. If you changed the port, set it in Tally: **W: WhatsApp → F12 Configure → Port**. The source is `tdl\WhatsAppConnector.tdl`; compile it again in TallyPrime Developer after every change (INSTALL.md, *The compiled Tally add-on*).
5. In Tally: **Gateway of Tally → W: WhatsApp → Alt+L Link WhatsApp**. Enter your number and type the code into WhatsApp on your phone (*Linked devices → Link a device → Link with phone number instead*).
6. One-time setup in the dashboard (http://localhost:3500). **Sign in with the email and password of the Licentic account your licence was issued to**: you become the admin, the plan is linked at once and the default admin is switched off. (Without a licence yet: first sign-in `admin@local` / `admin123`, after which you must choose your own password.) Then: business name, GSTIN, UPI ID and logo, and your plan (**Subscription**: buy the plan, then sign in).
7. Open any saved sales invoice in Tally and press **Alt+W**.

> Tip: fill in **Mobile No.** (with country code, e.g. `919876543210`) in party ledgers. That's where the add-on finds the WhatsApp number.

**Installing at a client site?** Follow [INSTALL.md](INSTALL.md). With the connector online (your server), the client's PC needs only the small **Tally WhatsApp Bridge** app (one .exe, no Node.js; it starts with Windows by itself) and the Tally add-on: dashboard → Settings → Tally connection → *Add a Tally PC*. Tally on a cloud / Remote Desktop server works too: each Windows login that uses Tally runs its own Bridge, and calls never cross between logins (see INSTALL.md, *Tally on cloud*). The guide also covers a fully local install, adding a client on the server, and what to check when Tally says it is not connected.

**Tally on a different PC from the connector?** Set `TDL_KEY=<secret>` in `.env` and allow port 3500 in Windows Firewall on the connector PC. On the Tally PC: **Gateway of Tally → W: WhatsApp → F12 Configure** → host = the connector PC's IP (e.g. `192.168.1.10`), port `3500`, key = the same secret.

### Test with your Tally first (safe)
Double-click **`test-with-tally.bat`**. It runs a read-only **self-test** against your Tally (`npm run selftest`), then starts **safe mode** (`npm run safe-test`): your real Tally data, simulated WhatsApp, so nothing reaches customers. See **[TESTING.md](TESTING.md)** for the step-by-step checklist inside Tally.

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
| `JWT_SECRET` | Optional. Key that signs dashboard sessions; if not set, a random key is created once per install and kept in its database |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Email for "Forgot password?" reset links and security notices (e.g. port 587, or 465 with `SMTP_SECURE=true`). Without `SMTP_HOST` the page explains how an administrator resets passwords |
| `BACKUP_DAYS` | Daily database copies kept in `data/backups` (default 7, `0` = off). Copy the data folder / volume to another place too (INSTALL.md, *Backups*) |
| `APP_URL` | Public address of the dashboard used in reset links, e.g. `https://tallywhatsapp.example.com` (set it when the connector is behind a reverse proxy) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First admin account, created on the first run only. Changing them later does not change the password: run `reset-password.bat` (or `node scripts/reset-password.js`) instead |
| `TALLY_URL`, `TALLY_COMPANY` | Defaults for the Tally connection (editable in Settings) |
| `TALLY_MOCK`, `WA_MOCK` | `true` = demo data / simulated WhatsApp |
| `RAZORPAY_KEY_ID/SECRET` | Optional Razorpay payment links in addition to UPI |
| `BUSINESS_*`, `COST_*` | Initial defaults (editable in Settings) |
| `LICENTIC_PRODUCT` | Optional. The connector's Licentic product code (`TALLY-WHATSAPP-CONNECTOR_UFPP`) is built in; set this only to use another product (for example in a Licentic sandbox). Billing is by subscription only |
| `LICENTIC_PRODUCT_NAME` | Product name as it appears on the customer's licence (used to pick the right licence; optional) |
| `LICENTIC_URL` | Licentic address (default `https://dashboard.licentic.org`) |
| `LICENTIC_API_URL` | Address the server calls for Licentic's API, if different (Docker on the Licentic server: `http://lms-backend:4000`); falls back to `LICENTIC_URL` if unreachable |
| `LICENTIC_FREE_PLAN` | Name of a free (₹0) licence type in Licentic, e.g. `Free Trial`. The portal then shows *Start your free 1-month trial*: Licentic creates the account and the free licence and emails a password link. When the trial ends and the customer buys the paid plan, their workspace moves to the new licence by itself. Empty: no trial |
| `LICENTIC_NUMBER_PRICE` | Price of one WhatsApp number per year shown when Licentic's price list cannot be read (default 2400; Licentic's price is what is charged) |
| `LICENTIC_USERS_PER_NUMBER` | Users included with each paid WhatsApp number (default 0: the plan includes only the admin, and users are bought with the add-on `dashboard-users`). Set 1 to also count one user per number |
| `LICENCE_OWNER` | Licentic email of this client's licence owner (several separated by commas). They sign in to the dashboard as admin with their Licentic password, even on a connector that is already set up |
| `TRUSTED_PROXIES` | Extra proxies whose `X-Forwarded-For` is trusted. Local networks (nginx, Docker) and Cloudflare are trusted already, so sign-in limits apply to each visitor's own address |
| `MULTI_WORKSPACE` | `true`: one address for every customer company. The portal (`/portal`) signs buyers in with Licentic, shows the plans and creates a workspace (a connector of its own) per licence. See INSTALL.md, *Workspaces* |
| `WORKSPACE_DOMAIN` | With wildcard DNS and certificate: workspaces also at `<name>.<WORKSPACE_DOMAIN>` (empty: `<address>/w/<name>`) |
| `LICENTIC_ADD_USERS_URL`, `LICENTIC_ADD_NUMBERS_URL` | Exact Licentic pages opened by *Buy more users* and *Add WhatsApp numbers* (default: the Licentic portal) |
| `WA_BAILEYS` | WhatsApp library: empty = Baileys 6.7; `7` = Baileys 7 (the maintained line). Try `7` if sending fails with "bad-request". Both use the same saved sessions, so switching needs no new QR scan |
| `TZ` | Time zone for automation times (reminders, daily send, summaries) and *today* counts. Docker default `Asia/Kolkata`; on Windows the PC's own zone |
| `DATA_DIR` | Folder for the database, WhatsApp sessions and backups (default `data/` in the install folder) |
| `LICENTIC_USER_PRICE` | Price of one extra user per year shown when the plan has no *Users* add-on in Licentic (default 500) |
| `LICENTIC_TENANT` | Licentic organization slug, if your Licentic account uses one |

## Project structure
```
src/
  server.js       Express + Socket.io, Tally entry points (/tally/send, /tally/chat), add-on download
  tdl.js          Bridge for the Tally add-on: XML endpoints called from inside Tally (localhost only).
                  Never calls Tally while Tally is waiting; sends are queued and processed right after.
  api.js          REST API for the dashboard
  whatsapp.js     Linked-device WhatsApp sessions (Baileys), one per number: QR / pairing code, send, receive (groups too),
                  history import, delivery receipts, one plan per number, demo mode
  limits.js       Meta-style sending limits per number: new people per 24 h, tiers, quality, campaigns on/off
  accounts.js     WhatsApp numbers (Company / a team member's own) and who may see each one
  tally.js        Tally XML client: vouchers, ledgers, bills, outstanding, statements, BS, P&L
  share.js        Builds a document (PDF + payment + template) and sends it
  automation.js   Auto-send, receipt thanks, scheduled reminders
  settings.js     Dashboard-editable settings & default templates
  pdf.js          Invoice / statement / report PDFs (logo, bank details, UPI QR)
  payments.js     UPI links, QR codes, Razorpay links
  licence.js      Licentic subscription: sign-in, licence check every 6 h, pause/resume WhatsApp, plans, tickets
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
- `GET /api/conversations` (`account=<number id>`) · `GET /api/conversations/:id/messages|profile` · `POST /api/conversations/:id/assign|status|link` · `POST /api/messages/send` (`conversationId`, or `phone` + `accountId`)
- `GET /api/companies` (Tally serial, companies, the number each sends from) · `PUT /api/companies` (`profile.accountId` per company, `tallyNumber`: `company` | `choose`) · `GET /tdl/numbers` (Company numbers for Tally's picker; `&acc=<name>` on a Tally send picks the number) · `GET/POST/PUT/DELETE /api/bridge…` (Tally Bridge PCs and connection codes, admin) · `POST /bridge/pair` · `WS /bridge/ws` (the Bridge app) · `GET /download/bridge`
- `GET/POST /api/wa/accounts` · `PATCH/DELETE /api/wa/accounts/:id` · `POST /api/wa/accounts/:id/link|default` · `GET/PUT /api/wa/accounts/:id/access` · `GET/POST /api/tally-users` · `PUT/DELETE /api/tally-users/:name` · `PUT /api/tally-users/rule` · `POST /api/wa/pair|logout` (`accountId`)
- `GET /api/history` · `POST /api/history/:id/resend`
- `GET /api/settings` · `PUT /api/settings/:key` (business, tally, templates, quickReplies, automation)
- `GET /api/automation/status` · `POST /api/automation/poll|reminders`
- `GET /api/license` · `POST /api/license/check|login|register|logout` · `GET /api/license/plans`
- `GET/POST /api/support/tickets` · `POST /api/support/tickets/:id/retry|reply` (status and replies come from Licentic's help desk, `/api/support`)
- `GET/POST/PATCH /api/users` · `GET /api/stats` · `GET /api/notifications`

## Operations
- `GET /healthz`: `{ ok, version, uptime }` when the server and database work (for monitoring; no sign-in).
- The connector stops cleanly on `docker stop` / Ctrl+C (WhatsApp numbers stay linked).
- Daily: a database copy in `data/backups` (`BACKUP_DAYS`), and old Tally PDF copies, finished send jobs and read notifications are removed (chats and messages are kept).
- `npm test`: sign-in, licensing, seats, access and shutdown tests, and the workspace portal end to end, against a fake Licentic.
- `npm run workspaces`: start with the workspace portal (same as `MULTI_WORKSPACE=true`).

## Notes
- **Your number's risk:** this links your normal WhatsApp or WhatsApp Business number as a linked device, the way WhatsApp Web does. It is not Meta's official WhatsApp Business API and is not made or approved by WhatsApp. WhatsApp can restrict or ban a number that sends many messages to people who do not know you, or that many people block or report. Sends are paced and capped automatically, which lowers the risk but cannot remove it. Use it for genuine messages to your own customers; never for unsolicited mass messaging. Buyers see this on the portal and when they link a number.
- **Code-signing:** see INSTALL.md, *Code-signing the Bridge*.
- **Licence owner sign-in:** the Licentic account the licence was issued to can always sign in to the dashboard with its Licentic email and password (and code, when Licentic asks for one). Its dashboard user is made, re-enabled or made admin as needed, so no one has to create the first account. On a new connector the first Licentic account with an active plan for this product becomes the owner; after that the owner's account (or `LICENCE_OWNER` in `.env`) signs in as admin, and an admin can change the owner by signing in to another Licentic account on the Subscription page. Anyone else whose Licentic account holds **this connector's licence** (the same licence key) signs in with their Licentic password as a team member, within the users the plan pays for. Everyone else needs an account made under **Team**. The server log says why a sign-in failed (wrong password, user disabled, no such user, licence not held).
- **Subscription:** the connector never stores a Licentic organization API key. It signs in as the customer and only reads that customer's own licences. The plan is checked every 6 hours; without internet it keeps working for up to 3 days after the last successful check.
- Everything is stored locally in `data/` (database + WhatsApp sessions: `wa-auth` for the first number, `wa-auth-<id>` for the others). Back it up and keep it private.

## License
MIT
