# Testing with your Tally

Follow these steps on the Windows PC that runs TallyPrime. Steps 1 and 2 are **read-only / safe**: nothing changes in Tally, and nothing is sent to customers until step 4.

## 0. Before you start
- TallyPrime open with your company loaded (ideally a **test copy** of the company for steps 3 and 4).
- TallyPrime XML port on: **F1 (Help) → Settings → Connectivity → Client/Server configuration → TallyPrime acts as: Both, Port: 9000**.
- Node.js LTS installed (https://nodejs.org).

### Test company with ready-made data (recommended)
Instead of touching your real company, create an empty company (e.g. **WA Test Company**; Educational mode is fine), open it alone in Tally and run:

```
node scripts/import-test-data.js masters
node scripts/import-test-data.js vouchers
```

The script refuses to run unless a company called "WA Test Company" is open. It creates GST, sales, purchase and bank ledgers; stock items; three debtors (one with `& ( )` in the name, one without Mobile No.) and a creditor; 3 Sales invoices (one numbered `TS/001/26-27`), a Sales Order, a Purchase Order, a part-payment Receipt, a Payment and a Journal, with one bill overdue. Edit the Mobile No. in `scripts/test-data/masters.xml` to your own test number first. In the dashboard set **Settings → Tally connection → Company name** to the test company.

## 1. Self-test (2 minutes, read-only)
Double-click **`test-with-tally.bat`** (or run `npm run selftest`).

It checks connection, company, ledgers and Mobile No., vouchers by number and MasterID, bill-wise bills, outstanding, ledger statement (and that each party's statement closing balance equals its Tally ledger balance), Balance Sheet, P&L, sample PDFs and speed. Each line shows PASS / WARN / FAIL.

- Report: `data\selftest\report.txt`
- Sample PDFs: `data\selftest\sample-*.pdf`. Open them and compare with the same voucher/report in Tally.
- Tally's raw replies: `data\selftest\raw-*.xml` (useful to send if something is wrong)

Options: `npm run selftest -- --vtype "Sales GST"` (your sales voucher type name), `--voucher SGE/101/26-27`, `--party "Sharma Traders"`.

## 2. Safe mode (real Tally data, WhatsApp simulated)
After the self-test, `test-with-tally.bat` starts **safe mode** (`npm run safe-test`). The connector reads your real Tally, but WhatsApp is simulated: messages are marked Sent → Delivered → Read without reaching anyone. Open http://localhost:3500 once (login `admin@local` / `admin123`). Safe mode does not check the subscription, so sending works without a plan.

## 3. Add-on inside Tally (in safe mode)
Load `tdl\WhatsAppConnector.tdl` (F1 → TDLs & Add-ons → Manage Local TDLs → Load on startup = Yes → add the full path). Restart Tally if asked.

| # | Do this in Tally | Expected result |
|---|---|---|
| 3.1 | Look at TDL status after loading | Loaded, no error. If error: note the line number |
| 3.2 | Gateway of Tally | New item **W: WhatsApp** |
| 3.3 | Press **W** | WhatsApp screen fills in: Linked, number, plan, your company, sent today… (not "Cannot reach") |
| 3.4 | **F12** Settings → change "Show a message after sending" to No → Ctrl+A | "Settings saved - Connected…" message. Restart Tally, open F12 again: the setting is still No. Set it back to Yes |
| 3.5 | **Alt+H** | Shortcuts screen |
| 3.6 | **F4** Receivables | Debtors with Dr balance and Mobile No.; amounts match Tally |
| 3.7 | On a party with Mobile No. press **Alt+W** | Question "Send a payment reminder to … (balance …) on WhatsApp …?" → Yes → "is being sent" message |
| 3.8 | **F6** Sent Log (wait ~10 s, re-open) | The reminder shows Read, cost Rs. 0.25, Note "from Tally" |
| 3.9 | Same party → **Alt+W** again | Warning "A payment reminder was already sent … Send again?" → No |
| 3.10 | **Alt+U** | Parties without Mobile No. |
| 3.11 | Display → Day Book → select a sales voucher → **Alt+W** | Question with voucher number, amount, party, number → Yes → sent |
| 3.12 | Open a sales voucher (alter) → **Alt+W** | Same; second time shows "already sent" warning |
| 3.13 | **Create a new Sales voucher** and save (Ctrl+A) | Voucher saves **normally**, then question "Saved. Send Sales No. … now?" → Yes → sent. Check the voucher exists in Day Book |
| 3.14 | Create a Receipt and save | Saves normally, then the receipt confirmation question |
| 3.15 | Create a **Payment/Journal** voucher and save | Saves normally, **no** WhatsApp question |
| 3.16 | Create a sales voucher for a party **without** Mobile No. | Saves normally, no question (tip only if switched on in F12) |
| 3.17 | Display → Account Books → Ledger → a party → **Ctrl+Alt+S** / **Ctrl+Alt+W**; **Alt+W** on a voucher row; Alter → Ledger → a party → **Alt+W** | Statement / reminder questions with the ledger balance (e.g. "balance 5,800.00 Dr"); Alt+W on a row asks to send that voucher |
| 3.18 | Party names with **& , ( ) /** and voucher numbers with **/** | Sent to the right party (check Sent Log / dashboard) |
| 3.19 | **Alt+B** / **F8** on WhatsApp screen → pick a party from the list → Ctrl+A | "Balance Sheet … is being sent" |
| 3.20 | **Alt+N** → party + message → Ctrl+A | "Message sent" |
| 3.21 | **Close the connector window**, press Alt+W on a voucher | Clear message "Cannot reach the WhatsApp Connector…"; Tally keeps working |
| 3.22 | Normal mode with no active plan (signed out in dashboard → Subscription) → Alt+W | "WhatsApp is paused … Buy or renew" before any question |
| 3.23 | Throughout | Tally never freezes or slows down when saving or pressing Alt+W |

Optional: load `tdl\WhatsAppConnector-Extras.tdl` as well and check Ledger Outstandings (Ctrl+Alt+S / Ctrl+Alt+W, question shows the right party and balance), Group Outstandings (Ctrl+Alt+W → choose party → question), Balance Sheet / P&L (Alt+W → send form). Save a new Sales invoice: Tally must ask **once**. If Tally shows an error for this file, remove it.

## 4. Real sending (one test number)
Stop safe mode, run `start-windows.bat`, link your WhatsApp (**W → Alt+L**, enter the code on your phone), set **your own mobile number** in a test party ledger, and send an invoice with Alt+W. Check on the phone: PDF opens, amounts and payment QR are correct, the UPI link opens your UPI app.

- Link a **different** WhatsApp number from the one in the test ledger. If you link the same phone, messages go to your "Message yourself" chat: they never show Delivered/Read, and replies typed on that phone are your own messages, so they do not appear as incoming replies.
- Sends made in safe mode are kept in the history but do not count as "already sent" (or as recent reminders) once real WhatsApp is linked.
- Until you fill in **Settings → Business profile**, documents show "My Business Pvt Ltd" and the placeholder UPI ID `mybusiness@upi`.

## What to send back if something fails
- The step number and what Tally showed (a photo/screenshot is fine)
- `data\selftest\report.txt` and the `raw-*.xml` files
- The connector window's last lines
