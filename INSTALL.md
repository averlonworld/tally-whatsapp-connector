# Installing at a client site

There are two ways to set up a client:

- **A. Online (recommended):** the connector runs on your server (for example `https://tallywhatsapp.averlonworld.org`). On the client's PC you install only the small **Tally WhatsApp Bridge** app and the Tally add-on. No Node.js, no router or firewall changes.
- **B. Local:** the whole connector runs on the client's PC with Node.js.

> **Tell every buyer before they pay:** the connector links their own WhatsApp number the way WhatsApp Web does. It is not Meta's official WhatsApp Business API and is not made or approved by WhatsApp. WhatsApp can restrict or ban a number that sends many messages to people who do not know it, or that many people block or report. The built-in sending limits lower this risk but cannot remove it. The portal, the linking screens (dashboard and Tally) and the feature sheet say this too.

Each connector serves **one business** (one database, one set of WhatsApp numbers). With option A every client gets their own copy on the server (see *Adding a client on the server* below).

---

## A. Online with the Tally Bridge

### How it works

- The Bridge runs quietly on the Tally PC and keeps one outgoing secure connection to your server.
- The server reads Tally through it (Tally's XML port on that PC). Only reading is allowed: nothing can change data in Tally.
- The Tally add-on keeps talking to `http://localhost:3500`. The Bridge answers there and forwards everything to the server. So the add-on and F12 stay exactly as they are.
- After the one-time setup the Bridge **starts with Windows by itself, with no window**. The client just opens Tally: WhatsApp is connected.

### On the client's PC (about 5 minutes)

1. **Download and run the Bridge:** on the Tally PC, open the dashboard (`https://<client>.your-domain`, or the workspace address), sign in as admin, open **Settings → Tally connection** and click **Download the Bridge app**. Run `TallyWhatsAppBridge.exe` within 30 minutes: the download carries a one-time connection code.
   - If the Bridge is not code-signed on your server, Windows may show *"Windows protected your PC"*: **More info → Run anyway**. To avoid this, sign it (see *Code-signing the Bridge*).
   - It connects by itself (nothing to paste), copies itself to `%LOCALAPPDATA%\TallyWhatsAppBridge` and starts with Windows from now on. Its page opens in the browser (`http://localhost:3500/bridge`). The downloaded file can be deleted.
2. **Tally is set up by itself:** the Bridge finds TallyPrime (the running copy, the installed one in Windows, or the usual folders), saves the add-on to `C:\ProgramData\TallyWhatsAppBridge\WhatsAppConnector.tcp` (the compiled add-on; Bridge 1.4 and older used `WhatsAppConnector.tdl` there, and Bridge 1.5 switches that line to the `.tcp` by itself the next time Tally is closed), adds it to Tally's `tally.ini` (*User TDL = Yes*) and turns on Tally's XML port there (*Client Server = Both*, port 9000 unless another is set).
   - Tally reads `tally.ini` when it starts, so the file is changed only while Tally is closed. If Tally is open, the Bridge page says **Close Tally**: the set-up finishes by itself as soon as Tally is closed. Then open Tally: the Gateway of Tally shows **WhatsApp**.
   - Tally in `Program Files`: Windows asks for permission once. Answer **Yes**.
   - A copy of the original is kept as `tally.ini.before-whatsapp`. Nothing else in the file changes, and an add-on already loaded by hand (under any file name) is not added twice.
   - The page's **Tally set-up** line shows the result; **Set up Tally** tries again. On a connection the Bridge also fetches the newest add-on (Tally uses it from its next start).
3. **Set up the dashboard** (business profile, subscription, WhatsApp link, Settings → Companies) as in steps 8 to 11 of option B below.

**By hand** (a shared server, Tally not found, or Windows permission refused; F12 then needs no change):

- **Tally's port:** **F1 Help → Settings → Connectivity → Client/Server configuration** → *TallyPrime acts as*: **Both**, *Port*: **9000**. Save and restart Tally.
- **Connection code:** **Settings → Tally connection → Add a Tally PC** shows a code like `tallywhatsapp.averlonworld.org/K7M4-Q2XP` (works once, for 30 minutes). Paste it on the Bridge page and click **Connect**.
- **Add-on:** **Settings → Tally connection → Download & install add-on**, save it (for example to `C:\TallyWhatsApp\WhatsAppConnector.tcp`). In Tally: **F1 Help → TDLs & AddOns → F4 Manage Local TDLs** → *Load selected TDL files on startup*: **Yes** → enter that path → Accept. It shows **Loaded**.

In the dashboard, **Settings → Tally connection** lists the connected PCs: online or offline, whether Tally is running, and **Rename / Remove**. While a PC is listed there, Tally is read only through the Bridge.

**Several Tally PCs in one office:** install the Bridge on each PC with its own connection code. A WhatsApp action from Tally reads the Tally of the PC it came from.

### Tally on cloud (Remote Desktop / shared server)

When Tally runs on a cloud server that people open with Remote Desktop, install the Bridge **on that server, inside the login where Tally runs**, not on the user's own PC. The steps are the same as above. With one login it also sets up Tally by itself. On a server where several logins use Tally, Tally's settings file is shared by every login, so the Bridge does not change it: set Tally up by hand (above), with each login's own port.

- **One business, one login:** works like a normal PC.
- **Several Windows logins on one server** (several users, or a hosting provider with many customers): **every login that uses Tally runs its own Bridge**, connected with its own code. The Bridge notices the shared server by itself (Windows Server, multi-session Windows, or another login already running a Bridge) and then:
  - answers `localhost:3500` for everyone, but passes each call only to the Bridge of the login it came from. A login without a Bridge gets *"Bridge is not running in your Windows login"*, never someone else's connection;
  - reads only the Tally open in its own login, and finds that Tally's port by itself;
  - shows *Shared server* and the login on its page (`http://localhost:3500/bridge`).
- **Each login's Tally needs its own port** (Tally: F1 Help → Settings → Connectivity → Client/Server: **Both**, port e.g. 9001, 9002…), because two Tallys on one server cannot share port 9000.
- **Start with Windows:** the Bridge starts when that user logs in. If the provider opens Tally as a single app (RemoteApp) instead of a full desktop, Windows may skip start-up programs: ask the provider to add `%LOCALAPPDATA%\TallyWhatsAppBridge\TallyWhatsAppBridge.exe --background` to the logon script, or start it by hand.
- **Old Bridges:** on a shared server every login must use Bridge **1.1.0 or newer**. A newer Bridge makes an older one that answers for everyone step aside.
- The server must allow outgoing HTTPS (port 443) to your connector.

### On the Tally PC: the Bridge page

Open `http://localhost:3500/bridge` on the Tally PC at any time to see the status, set up Tally again, change the connection (new code), or **Remove from this PC** (stops it, removes it from Windows start-up and from the dashboard, and takes its add-on line out of `tally.ini` when Tally is closed).

### If it doesn't connect (option A)

| What you see | Cause | Fix |
|---|---|---|
| F12: *"Settings saved – connector not reachable"* | The Bridge is not running on this PC | Run `TallyWhatsAppBridge.exe` again (or restart the PC). Open `http://localhost:3500/bridge` to check. |
| Bridge page: *Cannot reach …* | No internet, or a firewall blocks the server address | Check the internet. The Bridge needs outgoing HTTPS (port 443) to your server. |
| Bridge page: *Tally is not running, or its XML port is off* | Tally closed, or step 1 not done | Open Tally; set Client/Server to **Both**, port **9000**. Another port? Bridge page → Change connection → *Advanced: Tally address*. |
| Bridge page: *This PC was removed in the dashboard* | Someone clicked Remove | Make a new code and connect again |
| Error box: *Port 3500 on this PC is used by another program* | An old local connector (option B) still runs | Close it (and remove it from Windows start-up), then start the Bridge again |
| Bridge page, Tally set-up: *Windows permission was not given* | Tally is in Program Files and the Windows question was answered No | Click **Set up Tally** and answer **Yes**, or do it by hand (above) |
| Bridge page, Tally set-up: *Close Tally* stays | Tally is still open (also check the taskbar) | Close Tally; the set-up finishes by itself |
| Download: *This download link has expired* | The download was opened more than 30 minutes after it was made, or used already | Click **Download the Bridge app** again |
| Bridge page: *The connection code inside this download could not be used* | The code was used or expired before the app was run | Download the Bridge again, or paste a new code |
| Dashboard: *Tally Bridge is offline* | The Tally PC is off or the Bridge stopped | Start the PC / the Bridge |
| Bridge page stays on *Connecting…* / *Connection lost, retrying…* (Bridge 1.1 or older) | After sleep or a network change, an old Bridge can hang on one connection attempt | Install the new Bridge (below). From 1.2 on it gives up after 20 s and tries again, and a dead connection is noticed within about a minute. |
| Dashboard, Tally connection: *update to 1.2.0* next to a PC | That PC runs an older Bridge | Download the Bridge app and open it on that PC |
| Tally (shared server): *Bridge is not running in your Windows login* | This login has no Bridge of its own | Run `TallyWhatsAppBridge.exe` in this login and connect it with its own code |
| Bridge page (shared server): *The Tally at … belongs to another Windows login* | This login's Tally uses the same port as someone else's | Give this login's Tally its own port (Client/Server: Both, e.g. 9001); the Bridge finds it by itself |

### Updating the Bridge

Download the new `TallyWhatsAppBridge.exe` from the dashboard and run it: it replaces the running version and keeps its connection. The dashboard (Settings > Tally connection) shows *update to …* next to every PC with an older Bridge, and the Bridge page on that PC says *Update available*. Each PC's log is `%LOCALAPPDATA%TallyWhatsAppBridgeridge.log` (connects, disconnects with the reason, retries).

---

## Workspaces: one address for every customer (recommended for selling)

Set `MULTI_WORKSPACE=true` (and `APP_URL=https://tallywhatsapp.averlonworld.org`) in the env file the container uses (the `.env` next to `docker-compose.yaml`, or the file named by `ENV_FILE`), then `docker compose up -d --build`. Check: `/healthz` answers with `"gateway":true`, and the log shows `Tally WhatsApp Connector (workspaces)`. The address then opens the **portal**:

- **Buyer or admin:** signs in with their Licentic account (email, password, and code if Licentic asks for one). The portal lists their licences of this product. **Create a workspace** (company name, licence) makes the company's own connector and opens its dashboard, signed in as admin. No account has to be made by hand.
- **New customer:** sees the plans (₹2,400 + GST per WhatsApp number per year, the admin included; as many extra users as needed at ₹500 + GST each) with **Buy** buttons (Licentic checkout). After paying, they sign in and create their workspace.
- **Free 1-month trial** (when `LICENTIC_FREE_PLAN` names a ₹0 licence type in Licentic, e.g. `Free Trial` with 30 days, 2 WhatsApp numbers and 5 users): a new customer enters name, mobile and email on the portal. Licentic creates their account and free licence and emails a link to choose the password. They sign in and create their workspace. When the trial ends and they buy the paid plan, the workspace moves to the new licence by itself, with all its data. Each Licentic account can start the trial once.
- **Team member:** enters the company's workspace name, or opens `https://tallywhatsapp.averlonworld.org/w/<name>/`, and signs in with the email and password their admin gave them in Team.
- **Someone assigned the licence in Licentic** (same licence key) can open that workspace from the portal and comes in as a team member, within the paid users.

Each workspace is a complete connector of its own: its own process, database, WhatsApp numbers, Tally Bridges, backups and licence (`data/workspaces/<name>`). No company can see another's data, and one licence makes one workspace. The connector that ran here before becomes the **main** workspace, unchanged: its users sign in as before at `/w/main/` (or at `/` while it is the only workspace), and its paired Bridges keep working.

- **Tally Bridge:** the connection code in a workspace (Settings > Tally connection) is `tallywhatsapp.averlonworld.org/w/<name>/CODE`. Bridge 1.3 keeps that address for every call. Bridges paired before workspaces (no `/w/…`) belong to the main workspace.
- **Sub-domains (optional):** with a wildcard DNS record and certificate for `*.tallywhatsapp.averlonworld.org`, set `WORKSPACE_DOMAIN=tallywhatsapp.averlonworld.org`. Workspaces then also open at `<name>.tallywhatsapp.averlonworld.org`, each at its own browser address (the strongest separation between companies in one browser). Point the wildcard to the same container as the main address.
- **Size:** each workspace is one Node.js process (about 150–250 MB of memory with WhatsApp linked). Plan the server for the number of companies.
- **Logs:** every workspace's lines start with `[<name>]`. The portal's lines start with `[portal]`, for example `[portal] workspace "acme-traders" (Acme Traders) made by "owner@acme.in"`.
- `GET /healthz` on the gateway answers `{ ok, workspaces, running }`.

The other way, one container per customer (below), still works and needs no portal.

## Adding a client on the server (for your devops)

Each client (each company that buys a licence) gets **its own connector**: its own container, data, WhatsApp numbers and address. One shared connector cannot serve several companies, because it holds one company's Tally data, numbers and chats. That is why a second company's Licentic login is refused on someone else's connector.

### How selling works

| Who | Pays | Where it comes from |
|---|---|---|
| The buyer (admin) | ₹2,400 + GST per WhatsApp number per year; **the admin's login is included** | Licentic licence, limit `user-limit` = number of WhatsApp numbers |
| Each extra user | ₹500 + GST per user per year, as many as needed, on any number of WhatsApp numbers | Licentic plan add-on `dashboard-users` (its limit counts the admin: limit 4 = admin + 3 bought) |

1. The customer buys in Licentic (or you assign the licence to their email).
2. You run **one command** on the server (below). It gives them `https://<client>.tallywhatsapp.averlonworld.org`.
3. The customer opens that address and signs in with **their Licentic email and password**. They are the admin and their plan is read from Licentic.
4. They add their team in **Team → Add member** (the team members do not need Licentic accounts). When all paid places are taken, **Buy more users** opens Licentic; after paying, **Subscription → Check again**.

### One command per client (recommended)

Once, on the server: a wildcard DNS record `*.tallywhatsapp.averlonworld.org` pointing to the server, a wildcard certificate, and `deploy/nginx-clients.conf` in the central Nginx. Every client address then works without touching nginx again. Then for each new client:

```bash
scripts/new-client.sh <client> <licence-owner-email>
```

For example, `scripts/new-client.sh sharma owner@sharmatraders.in` makes `clients/sharma.env` (address, `LICENCE_OWNER`), starts `twc-sharma` and prints the address to send to the customer. Run it again after a `git pull` to update that client; its data is kept.

### By hand

In the repository folder on the server:

1. Make the client's settings file `clients/<client>.env` (copy `.env.example`; at least `APP_URL=https://<client>.tallywhatsapp.averlonworld.org`). The `clients/` folder is not in git.
2. Start the client's container:

   ```bash
   CONTAINER_NAME=twc-<client> ENV_FILE=clients/<client>.env docker compose -p twc-<client> up -d --build
   ```

   `-p twc-<client>` gives the client its own data volume (`twc-<client>_tally_whatsapp_data`). The first client can simply use the existing `tally-whatsapp-connector` container.
3. In the central Nginx add a server block for `<client>.tallywhatsapp.averlonworld.org` like the one in `nginx.conf`, with `proxy_pass http://twc-<client>:3500;`. Keep the WebSocket headers (`Upgrade` / `Connection`) on `location /`: the Bridge connects at `/bridge/ws`, the dashboard at `/socket.io/`. A wildcard DNS record and certificate (`*.tallywhatsapp.averlonworld.org`) saves a step per client.
4. Assign the client's licence in Licentic to the client's email (`user-limit` = number of WhatsApp numbers; the admin is included, and users are bought with the *Users* add-on `dashboard-users`). Put the same email in the client's env file as `LICENCE_OWNER=<email>` (needed when the connector was already set up before; harmless otherwise). Then the client opens `https://<client>.tallywhatsapp.averlonworld.org` and **signs in with that Licentic email and password**: they become the admin, the plan is linked and the default admin is switched off. No account has to be made for them. (Without a licence: sign in with `admin@local` / `admin123`, or the `ADMIN_EMAIL` / `ADMIN_PASSWORD` set in the client's file, and choose a new password at once. Until that is done the server answers nothing else for that sign-in.)

### Reaching Licentic from the container

Licentic (`dashboard.licentic.org`) runs on the same server as the connector. From inside a container the server's own public IP does not answer, so the Subscription page showed *Cannot reach Licentic (UND_ERR_CONNECT_TIMEOUT)* and after 72 hours *Not active* (WhatsApp paused).

So the connector talks to Licentic's API container directly over the shared `prod-network`: `docker-compose.yaml` sets `LICENTIC_API_URL=http://lms-backend:4000`. Links shown to people (Buy, portal) still use `LICENTIC_URL`. If the API address cannot be reached at all, the connector tries the public address once more (mapped to the host by `extra_hosts`). Check it after `docker compose up -d`:

```bash
docker exec tally-whatsapp-connector node -e "fetch('http://lms-backend:4000/api/public/pricing/TALLY-WHATSAPP-CONNECTOR_UFPP').then(r=>console.log('OK',r.status)).catch(e=>console.log('FAIL',e.cause||e))"
```

`OK 200` is right. `FAIL ... ENOTFOUND` means the containers don't share a network: check that `lms-backend` is on `prod-network` (`docker network inspect prod-network`). If Licentic moves to another server, put `LICENTIC_API_URL=` (empty) and `LICENTIC_HOST_IP=<its public IP>` in the `.env` next to `docker-compose.yaml` and recreate the container.

### "Cannot reach WhatsApp"

If the WhatsApp card stays *Offline: Cannot reach WhatsApp (…)*, an admin presses **Check connection** on that card: it shows each step below with OK or Failed. Or check from the server:

```bash
docker exec tally-whatsapp-connector node scripts/check-whatsapp.js
```

It checks DNS, the version list on GitHub, `https://web.whatsapp.com`, and that WhatsApp offers a fresh test session a QR code (nothing is linked or sent). The last line should be *All good*. A `FAILED` line names what is blocked: the server's firewall or provider must allow outgoing HTTPS (443, and 5222) to `web.whatsapp.com` and `*.whatsapp.net`. The container's log also shows why each connection closed: `docker logs tally-whatsapp-connector 2>&1 | grep "connection closed"`.

### Backups

- **Built in:** every day the connector copies its database (chats, contacts, settings, team, queued sends) to `data/backups/connector-YYYY-MM-DD.db` while it runs, and keeps the last 7 days (`BACKUP_DAYS` in the client's file; `0` = off).
- **Also needed:** those copies live on the same disk as the data. Copy each client's data volume to another place every day (for example a nightly `docker run --rm -v twc-<client>_tally_whatsapp_data:/d -v /backup:/b alpine tar czf /b/twc-<client>-$(date +%F).tgz -C /d .` and send `/backup` off the server).
- **Restore:** stop the container, put the chosen `connector-YYYY-MM-DD.db` in place of `data/connector.db` (remove `connector.db-wal` and `connector.db-shm`), start it again. WhatsApp sessions (`data/wa-auth*`) are in the volume backup; without them each number is linked again with a QR scan.

To update every client: `git pull`, then run the command of step 2 again for each client (the image is shared; `--build` is needed only once).

The Docker image builds `TallyWhatsAppBridge.exe` itself (it downloads Windows `node.exe` from nodejs.org and checks its SHA-256), so **Download the Bridge app** works on every client's dashboard. To build it on a Windows PC instead: `npm run build:bridge` (output: `bridge-dist\TallyWhatsAppBridge.exe`).

### The compiled Tally add-on (WhatsAppConnector.tcp)

Clients get the add-on compiled by TallyPrime Developer, `tdl/WhatsAppConnector.tcp`, not its source: the dashboard's **Download & install add-on** and the Bridge (1.5 and newer) install the `.tcp`. The source `tdl/WhatsAppConnector.tdl` stays in the repository; Bridges 1.4 and older keep fetching it until they update themselves, and a connector without a `.tcp` offers the `.tdl` as before.

- **After every change to `tdl/WhatsAppConnector.tdl`, compile it again** in TallyPrime Developer and replace `tdl/WhatsAppConnector.tcp` in the same pull request. The `.tcp` is not built on deploy: an old `.tcp` means clients get the old add-on.
- The `.tcp` cannot be changed per connector, so it always calls `localhost:3500` (the Bridge, or a connector on its default port). A connector installed on the Tally PC with another `PORT`: in Tally, **W: WhatsApp → F12 Configure → Port**. The dashboard's install steps say so.
- `WhatsAppConnector-Extras.tdl` is still offered as source.
- `.gitattributes` marks `*.tcp` as binary, so git never changes its bytes.

### Code-signing the Bridge

Unsigned, the Bridge shows as *Unknown publisher*, and Windows SmartScreen may say *"Windows protected your PC"*, which puts buyers off at the first step. Signed, Windows shows your company as the publisher. A new certificate can still get the SmartScreen warning for a while, until enough people have downloaded the signed app. Microsoft no longer lets EV certificates skip this.

**1. Get a code-signing certificate.** Buy an OV or EV code-signing certificate issued to your company from a certificate authority, such as Sectigo, DigiCert, SSL.com or Certum. Its key comes on a USB token or in the CA's cloud signing service; CAs no longer issue keys as files. So the Docker build cannot sign by itself: you sign on a Windows PC, once per Bridge version.

**2. Build and sign on a Windows PC** (with this repository and Node.js; the token or the cloud tool set up):
```
npm ci
npm run build:bridge
set BRIDGE_SIGN_CMD=signtool sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 /a "{file}"
npm run sign:bridge
```
`BRIDGE_SIGN_CMD` is your CA's signing command, with `{file}` where the program goes; `scripts/sign-bridge.js` has more examples. The script signs, checks that Windows calls the signature *Valid*, and puts `TallyWhatsAppBridge.exe` and `version.json` in `bridge-signed\`.

**3. Put both files on the server**, in the data folder (it is shared by all workspaces and kept across updates):
```
docker exec tally-whatsapp-connector mkdir -p /app/data/bridge-signed
docker cp bridge-signed/. tally-whatsapp-connector:/app/data/bridge-signed/
```
For a local install (option B): the connector's `data\bridge-signed\` folder. `BRIDGE_SIGNED_DIR` can point elsewhere.

**4. Check:** the dashboard's Bridge pane no longer says the app is not signed. Download it and open **Properties → Digital Signatures** in Windows.

The server keeps adding each buyer's connection code to the download. With a signed app the code goes inside the signature block, so Windows still calls the signature valid. On the rare PCs where an admin has turned on Windows' strict signature check (`EnableCertPaddingCheck`), the download with a code shows as not signed. There, use the plain download (`/download/bridge`) and **Add a Tally PC** for a code to paste.

**Each new Bridge version:** build, sign and copy again. Until you do, the server offers the newer unsigned build, never an older signed one, so updates are not held back.

---

## B. Local install (whole connector on the client's PC)

The connector runs on the client's computer next to Tally. Do **not** point the add-on (F12) at a website address: the add-on speaks plain `http` and does not follow a redirect to https, and the server cannot reach the client's Tally. For an online server use option A.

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
   - Path: `C:\TallyWhatsApp\tdl\WhatsAppConnector.tcp`, the compiled add-on (optionally `WhatsAppConnector-Extras.tdl` on the next line). Accept.
   - Connector on another port than 3500: the `.tcp` always calls port 3500, so set **Port** in step 7 to the connector's port.
   - The list should show it as **Loaded**.
7. **Connect Tally to the connector:** open **Gateway of Tally → W: WhatsApp → F12 Configure**.
   - Host: `localhost`. Port: `3500`. Key: leave empty. Accept.
   - Expected: *"Configuration saved – Connected to the WhatsApp Connector at localhost:3500"*.
8. **Set up the dashboard** at http://localhost:3500:
   - Sign in with the Licentic email and password the licence was issued to (you become the admin). Without a licence yet: `admin@local` / `admin123`, then choose a new password.
   - Fill in **Settings → Business profile** (name, GSTIN, UPI ID, logo).
   - **Subscription**: buy the plan for as many WhatsApp numbers as you will link (₹2,400 + GST per number per year), then sign in. One plan covers one Tally serial number; more numbers can be added later (Subscription > Add WhatsApp numbers).
9. **Link WhatsApp:** in Tally **W: WhatsApp → Alt+L**, or in the dashboard **Settings → WhatsApp numbers**. On the phone: *Linked devices → Link a device → Link with phone number instead*, and type the code.
10. **Settings → Companies:**
    - Tick the companies that use WhatsApp.
    - Pick the WhatsApp number each company sends from.
    - Choose *Always the company's number* or *Choose in Tally when sending*.
11. **Test:** put a Mobile No. with country code (e.g. `919876543210`) in a party ledger. Open one of that party's sales invoices and press **Alt+W**.
12. **Start automatically with Windows:** press Win+R, type `shell:startup`, and put a shortcut to `start-windows.bat` in the folder that opens.

### Tally on other PCs in the same office (optional)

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

### If it doesn't connect (option B)

| What you see | Cause | Fix |
|---|---|---|
| F12: *"Settings saved – connector not reachable"* | The connector window isn't running, or the host is wrong (for example a website address) | Open http://localhost:3500 on the connector PC. If it doesn't load, run `start-windows.bat` and read the window for errors, such as port 3500 already in use. |
| *"Access denied: the Tally add-on must run on the same computer…"* | Tally is on another PC and the key is missing or different | Use the same `TDL_KEY` in `.env` and in F12 |
| The dashboard shows no vouchers or says Tally isn't connected | Tally's port 9000 is off, or no company is open | Step 5: http://localhost:9000 must answer, and a company must be open in Tally |
| TDL Management shows an error or *not loaded* | Wrong file path | Choose the file again in step 6 |
| Alt+W says WhatsApp is off for this company | The company isn't ticked | Step 10 |
| Messages don't go out | WhatsApp isn't linked, or the plan isn't active | Steps 8 and 9; the dashboard header shows both |

### Updating a client (option B)

1. Close `start-windows.bat`.
2. Download the new `production` ZIP and extract it over `C:\TallyWhatsApp`. The `data` folder and `.env` stay as they are.
3. Delete the `node_modules` folder, so new packages get installed.
4. Start `start-windows.bat` again (it reinstalls `node_modules` on its own).
5. In Tally reload the add-on: **F1 Help → TDLs & AddOns → F4 → Accept**.
