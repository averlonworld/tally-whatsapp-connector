# Installing at a client site

Step-by-step guide for installing the Tally WhatsApp Connector on a client's computer.

## Before you start: where the connector runs

The connector must run **on the client's own computer, next to Tally** (or on a PC in the same office network). It reads vouchers from Tally's port 9000, and the add-on inside Tally talks to it at `http://localhost:3500`.

Do **not** point a client's Tally at an online server (for example `https://tallywhatsapp.example.com`). It cannot work:

- The server cannot reach the client's Tally. On the server, `TALLY_URL` points at the server itself, not at the client's PC.
- The Tally add-on speaks plain `http`. A website that redirects http to https is "not reachable" for Tally, because Tally does not follow the redirect.
- Requests from another computer are refused unless both sides share the same `TDL_KEY`.

Each connector serves **one business** (one database, one set of WhatsApp numbers), so every client gets their own install.

## Step-by-step on the client's PC

Use the PC where Tally runs. With multi-user Tally, use the main PC (the one that keeps the Tally data).

1. **Check:** TallyPrime 2.0 or later, internet access, and an administrator account on Windows.
2. **Install Node.js LTS** from https://nodejs.org with the default options.
3. **Get the connector:** on GitHub open the `production` branch, click **Code → Download ZIP**, and extract it to `C:\TallyWhatsApp`. Never copy another install's `data` folder or `.env` file.
4. **Start it:** double-click `C:\TallyWhatsApp\start-windows.bat`.
   - The first run installs everything (a few minutes), creates `.env` and opens http://localhost:3500.
   - Leave that window open, or minimise it.
5. **Turn on Tally's port:** in Tally open **F1 Help → Settings → Connectivity → Client/Server configuration**.
   - *TallyPrime acts as*: **Both**. *Port*: **9000**. Save and restart Tally.
   - Check: open http://localhost:9000 in a browser on that PC. It should say Tally's server is running.
6. **Load the add-on:** open **F1 Help → TDLs & AddOns → F4 Manage Local TDLs**.
   - *Load selected TDL files on startup*: **Yes**.
   - Path: `C:\TallyWhatsApp\tdl\WhatsAppConnector.tdl` (optionally `WhatsAppConnector-Extras.tdl` on the next line). Accept.
   - The list should show it as **Loaded**.
7. **Connect Tally to the connector:** open **Gateway of Tally → W: WhatsApp → F12 Configure**.
   - Host: `localhost`. Port: `3500`. Key: leave empty. Accept.
   - Expected: *"Configuration saved – Connected to the WhatsApp Connector at localhost:3500"*.
8. **Set up the dashboard** at http://localhost:3500:
   - Sign in with `admin@local` / `admin123`, then choose a new password.
   - Fill in **Settings → Business profile** (name, GSTIN, UPI ID, logo).
   - **Subscription**: buy the plan, then sign in. One plan covers one Tally serial number.
9. **Link WhatsApp:** in Tally **W: WhatsApp → Alt+L**, or in the dashboard **Settings → WhatsApp numbers**. On the phone: *Linked devices → Link a device → Link with phone number instead*, and type the code.
10. **Settings → Companies:**
    - Tick the companies that use WhatsApp.
    - Pick the WhatsApp number each company sends from.
    - Choose *Always the company's number* or *Choose in Tally when sending*.
11. **Test:** put a Mobile No. with country code (e.g. `919876543210`) in a party ledger. Open one of that party's sales invoices and press **Alt+W**.
12. **Start automatically with Windows:** press Win+R, type `shell:startup`, and put a shortcut to `start-windows.bat` in the folder that opens.

## Tally on other PCs in the same office (optional)

On the connector PC:

- Add `TDL_KEY=<any long secret>` to `C:\TallyWhatsApp\.env` and restart `start-windows.bat`.
- Allow port 3500 in Windows Firewall (PowerShell as administrator):

```powershell
New-NetFirewallRule -DisplayName "Tally WhatsApp Connector" -Direction Inbound -Protocol TCP -LocalPort 3500 -Action Allow
```

On each other PC: load the same add-on file (copy the `tdl` folder or use a shared path), then in **F12 Configure**:

- Host: the connector PC's IP address (e.g. `192.168.1.10`)
- Port: `3500`
- Key: the same secret as `TDL_KEY`

Give the connector PC a fixed IP address on the router so this keeps working.

## If it doesn't connect

| What you see | Cause | Fix |
|---|---|---|
| F12: *"Settings saved – connector not reachable"* | The connector window isn't running, or the host is wrong (for example a website address) | Open http://localhost:3500 on the connector PC. If it doesn't load, run `start-windows.bat` and read the window for errors, such as port 3500 already in use. |
| *"Access denied: the Tally add-on must run on the same computer…"* | Tally is on another PC and the key is missing or different | Use the same `TDL_KEY` in `.env` and in F12 |
| The dashboard shows no vouchers or says Tally isn't connected | Tally's port 9000 is off, or no company is open | Step 5: http://localhost:9000 must answer, and a company must be open in Tally |
| TDL Management shows an error or *not loaded* | Wrong file path | Choose the file again in step 6 |
| Alt+W says WhatsApp is off for this company | The company isn't ticked | Step 10 |
| Messages don't go out | WhatsApp isn't linked, or the plan isn't active | Steps 8 and 9; the dashboard header shows both |

## Updating a client

1. Close `start-windows.bat`.
2. Download the new `production` ZIP and extract it over `C:\TallyWhatsApp`. The `data` folder and `.env` stay as they are.
3. Delete the `node_modules` folder, so new packages get installed.
4. Start `start-windows.bat` again (it reinstalls `node_modules` on its own).
5. In Tally reload the add-on: **F1 Help → TDLs & AddOns → F4 → Accept**.
