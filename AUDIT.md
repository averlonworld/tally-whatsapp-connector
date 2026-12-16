# Audit: accounts, sign-in and licensing (release 1.1.0)

This audit covers how dashboard accounts are made, how people sign in, and how the Licentic licence decides who may use the connector. These were the reported problems: only one user could ever sign in, no team accounts could be made, and a customer who had been assigned a licence could not get in easily.

Run the checks with `npm test`. It starts a fake Licentic and a throwaway connector, so nothing real is contacted.

## What was wrong and what changed

| # | Problem | Effect | Fix |
|---|---|---|---|
| 1 | Licentic's `user-limit` was read **only** as the number of WhatsApp numbers. Users came only from the `dashboard-users` add-on, and the total was always **1** without it. | A licence assigned with `user-limit` 5 still allowed **1 user**. *Add member* always failed with "Your plan pays for 1 user", and nobody but the admin could sign in. | Each paid WhatsApp number now includes one user (`LICENTIC_USERS_PER_NUMBER`, default 1, as the price list says). The `dashboard-users` add-on adds the extra users bought. A total on the licence (`maxUsers`, `seats`) is honoured too. |
| 2 | Licences the seller assigns by hand (Licentic `own-licenses`) lost their limits (`maxLimits`) when they were read. | Assigned licences always counted as 1 user and 1 number. | Limits, product code and user totals are kept for assigned licences. |
| 3 | Limits were read only as a plain object. | Limits sent as a list (`[{slug, value}]`) or as nested objects read as 0, so the count fell to 1. | Objects, Maps and lists are all read, and names are compared in lower case. |
| 4 | Licence status was compared case-sensitively (`'active'`). | `ACTIVE` or `trial` from Licentic counted as "not active", so WhatsApp was paused. | Status is normalised; `active`, `trial` and `trialing` work. |
| 5 | Product matching used only the product name. | A licence whose display name differs from the code was ignored. | A licence that carries this product's code or id also matches. |
| 6 | Someone given a licence still needed someone else to create their account, or the shared default `admin@local` / `admin123`. | Onboarding was hard, and the default password is published in the README. | **Licence owner sign-in:** the Licentic email and password the licence was issued to work on the dashboard sign-in page (with the code, when Licentic asks for one). On a new connector, the first Licentic account with an active plan for this product becomes the owner and admin. The plan is linked and the default admin is switched off. After that only the owner's Licentic account works this way. |
| 7 | **Security:** the session token kept the role it was made with. | A demoted admin kept admin rights for up to 7 days. | The role is read from the database on every request. |
| 8 | An admin could disable or demote themselves, or the last admin. | The connector could be left with no admin. | Refused, with a clear message. |
| 9 | `PATCH /users/:id` on an unknown id answered "ok". Email and name were not checked when adding a member. | Silent failures and junk accounts. | 404 for an unknown user; email format, name length and duplicate checks. |
| 10 | Paid places: admins first, then the oldest members. | The licence owner could land beyond the plan behind an older admin. | The licence owner always takes the first place. |
| 11 | Team page: *Make admin/agent* had no error handling, and the paid users counter was missing. | Silent failures, and admins could not see why *Add member* failed. | Errors are shown; the page reads "N of M paid users in use", with *Add users to the plan* when full. |
| 12 | The data folder was fixed to `data/`. | Hard to run several clients or tests from one install. | `DATA_DIR` sets another folder (campaign media follows it). |

| 13 | Behind Cloudflare, every visitor looked like a Cloudflare server (`172.64.0.0/13`...): only local proxies were trusted. | Wrong-password limits (30 per address) hit everyone behind the same Cloudflare server, and the 5-per-email lock moved between edge addresses. | Cloudflare's published ranges and local networks are trusted proxies (`src/proxies.js`, more via `TRUSTED_PROXIES`); the visitor's own address is used. |
| 14 | Only the licence owner could sign in with Licentic, and only on a new connector or after an admin linked it. | Someone assigned the licence in Licentic (e.g. a colleague), or the owner of a connector set up earlier, still got "Incorrect email or password". | Anyone whose Licentic account holds this connector's licence (same key) signs in as a team member, within the paid users. The seller can name the owner per connector with `LICENCE_OWNER`. |
| 15 | The log said only "failed sign-in". | Nobody could tell a wrong password from a missing or disabled user. | The log line names the reason: wrong password, user disabled, no such user, or licence not held. |

Team changes (members added, role changes, enabling or disabling) are now written to the server log with who made them.

## Reading the server log

- `failed sign-in for "x": no dashboard user with this email`: add them under **Team**, or assign them this connector's licence in Licentic (they then sign in with their Licentic password).
- `failed sign-in for "x": this user is disabled`: **Team → Enable** (needs a free paid place).
- `failed sign-in for "x": wrong password`: they use **Forgot password?** (needs SMTP), an admin sets a password in **Team**, or on the server run `node scripts/reset-password.js x` (Docker: `docker exec -it <container> node scripts/reset-password.js x`).
- `Licentic account "x" not let in: their Licentic account does not hold this connector's licence`: assign the licence to them, or add them under **Team**.
- `reset requested for unknown "x"`: same as *no dashboard user*. Password reset only works for existing users.
- `[licence] <plan> active till <date>: N WhatsApp number(s), M user(s)`: what the licence pays for, after each check.

## How seats are counted now

```
users paid = 1 (the admin, included in the plan)
           + users bought with the "dashboard-users" add-on (its limit − 1)
           (at least a total named on the licence: maxUsers / seats)
```

Users don't depend on the WhatsApp numbers. `LICENTIC_USERS_PER_NUMBER=1` would also count one user per number (off by default).

Examples:
- 1 number, Users add-on at 4 → 1 number, **4 users** (admin + 3 bought).
- 2 numbers, Users add-on at 3 → 2 numbers, **3 users**.
- 5 numbers, no users bought → 5 numbers, **1 user** (the admin).

Order of the paid places: the licence owner, then admins, then the oldest members. A member beyond the plan cannot sign in. An admin beyond the plan gets only Subscription, Team and Support, to sort it out.

## Selling a licence: the steps

1. In Licentic, give the Standard licence type the add-on `dashboard-users` (Users, ₹500, 1 included) once. Then the customer buys the plan, or you assign it to their email (`user-limit` = number of WhatsApp numbers).
2. The customer opens their connector and signs in with **that Licentic email and password**. They are the admin, the plan is active and the default admin is switched off.
3. They buy as many users as they need inside the dashboard (**Team → Buy more users**: Licentic prices, Razorpay on the page), then add them under **Team → Add member**.
4. New places appear by themselves within a minute of paying (or **Subscription → Check again**; the automatic check runs every 6 hours).

## Security notes

- Licentic is asked to check a password for the licence owner's email (or `LICENCE_OWNER`), on a brand-new connector (no admin has chosen their own password and no owner is recorded), or, once a plan is linked, to see whether the account holds this connector's licence key. An installed connector cannot be claimed by another Licentic customer, even one with a valid licence of their own.
- Signing out of Licentic on the Subscription page keeps the recorded owner. An admin changes the owner by signing in to another Licentic account there.
- The wrong-password limits (5 per email per address, 30 per address, in 15 minutes) also apply to Licentic sign-ins.

## Whole-codebase review (security, reliability, operations)

Every server module, the dashboard and the Tally pop-up were reviewed. Each fix below is covered by `npm test` or was checked in a browser.

| # | Area | Problem | Effect | Fix |
|---|---|---|---|---|
| 16 | **Security (XSS)** | The ledger name from a link (`/tally/chat?ledger=…`) was put into a dialog title unescaped. A Tally ledger name reached another dialog the same way. | A crafted link sent to a signed-in user ran the attacker's script in their dashboard session (confirmed in a browser with the old code). | Dialog titles and labels are escaped. |
| 17 | Security | Pages had no Content-Security-Policy. | Injected markup could load scripts from, or send data to, other sites. | CSP (scripts, styles, data only from this server; PDF previews as `blob:`), Permissions-Policy. Every page was checked in a browser with no CSP errors. |
| 18 | Access | `/share`, `/share/bulk` and *Resend* accepted any WhatsApp number id. | An agent could send from a colleague's personal number or a number they were not given. | The number must be one the user may use (admins: any). |
| 19 | Access | A chat could be assigned to any user id, even one that did not exist or was disabled. | Chats assigned to nobody visible. | Only active users. |
| 20 | Access | *Send the day's vouchers now* was open to agents, unlike the other *run now* buttons. | Any agent could send every voucher of the day to every party. | Admins only. |
| 21 | Security | The TDL key was compared with `===`. | Timing side channel (theoretical). | Constant-time comparison. |
| 22 | Scheduling | The Docker image ran on UTC. | *Reminders at 10:00* went out at 15:30 India time; daily send, owner summary and monthly statements were shifted the same way. *Sent today* reset at 05:30. | `TZ=Asia/Kolkata` in the image and compose file (`TZ` overrides it); *today* counts use the local day. |
| 23 | Operations | No clean stop: `docker stop` killed the process. | WhatsApp sockets and the database were cut mid-write. | SIGTERM/SIGINT stop new requests, close WhatsApp sockets (numbers stay linked) and the database; forced after 10 s. |
| 24 | Operations | Folders and tables that only grow: Tally PDF copies, finished send jobs, read notifications, used reset links. | The disk fills over months. | Daily tidy-up: Tally PDFs older than 30 days, finished jobs and read notifications older than 90 days, used or expired reset links. Chats and messages are never removed. |
| 25 | Operations | No health endpoint. | Monitoring had to load the whole dashboard. | `GET /healthz` checks the database and answers `{ ok, version, uptime }` without sign-in. |
| 26 | Robustness | Malformed JSON and unknown `/api` addresses got Express's HTML error page (with a stack trace outside production). | Leaked internals; the dashboard showed "Request failed". | JSON errors without stack traces; JSON 404 for unknown API addresses. |
| 27 | Robustness | Inbox messages had no length check; the *Sent History* limit was not bounded. | Huge or empty messages; very slow queries. | Messages must have text and are at most 20,000 characters; history returns at most 5,000 rows. |
| 28 | Tally pop-up | The pop-up's sign-in box was pre-filled with `admin@local`, and an account still to choose a password, or needing a code, got a session that could not send. | Confusing sign-in from Tally. | It is pre-filled with the last email used, and points to the dashboard for those two cases. |

| 29 | Sign-in | Every refusal said "Incorrect email or password", even when Licentic itself refused the password, or the licence belonged to another company's connector. | Customers who were assigned a licence could not tell what was wrong. | The message names the reason: Licentic refused the password (with Licentic's own words and how to set it), the licence belongs to another company's connector (sign in at your own address), no account here (ask your admin), or account switched off. A wrong password of an existing user still says "incorrect". |
| 30 | Selling | A new customer had no connector of their own unless someone set one up by hand. | Customers signed in on someone else's connector and were refused. | `scripts/new-client.sh <client> <owner-email>` sets up a customer's connector in one command; `deploy/nginx-clients.conf` serves every `<client>.tallywhatsapp.averlonworld.org` with no nginx change per customer. |
| 31 | Purchase | When every paid user place was taken, Team only linked to Subscription; with no plan linked there was no hint at all. | Admins could not find where to buy users. | Team shows **Buy more users (₹500 + GST per user / year)**, which opens Licentic. Without a plan it says what to do. The Licentic pages can be set exactly (`LICENTIC_ADD_USERS_URL`, `LICENTIC_ADD_NUMBERS_URL`). |

| 32 | **Selling (SaaS)** | One address could serve only one company. A second buyer's Licentic sign-in was refused ("belongs to another company's licence"), and there was no place to buy, create a workspace and sign in. | Customers who were assigned a licence could not get in. | **Workspaces** (`MULTI_WORKSPACE=true`): a portal where buyers sign in with Licentic, see plans with Licentic checkout, and create a workspace per licence. Each workspace is a connector of its own: process, database, WhatsApp, Bridges and licence. The portal hands the sign-in over (sealed with AES-256-GCM, 2 minutes, one use, in the address fragment), so the owner lands in their dashboard as admin. The earlier connector is kept as the "main" workspace. 38 end-to-end tests. |
| 33 | Security | Behind the gateway every request comes from 127.0.0.1, which the add-on routes trusted as "this computer". | Anyone could have called a workspace's Tally routes. | In a workspace, "this computer" is never trusted; the add-on needs its Bridge token (or `TDL_KEY`). |
| 34 | Security | A new connector had the default admin (`admin@local` / `admin123`) until its owner signed in. | A short window with a published password. | Workspaces from the portal have no default admin; the owner comes in from the portal. |

| 35 | Selling | No free trial, and a workspace stayed tied to its first licence. | Customers couldn't try before buying; after a trial, the paid plan wouldn't have reached their workspace. | Free 1-month trial on the portal (Licentic free plan via `/api/external/register`, `LICENTIC_FREE_PLAN`); when a workspace's licence ends and the owner has a new active licence, the workspace moves to it and restarts. Users don't depend on WhatsApp numbers: the admin is included, extra users are bought as needed, inside the dashboard. |

| 36 | WhatsApp | An unscanned QR code (WhatsApp ends it: 408) showed "Cannot reach WhatsApp" and the next code came after up to 60 s; every attempt first looked up the WhatsApp version online (up to 2 × 10 s). | Linking felt broken and slow. | A new QR code comes at once; after 3 unscanned codes the card shows "Show a new QR code". The version is looked up once every 6 hours (the last known one is used meanwhile). |
| 37 | WhatsApp | "Restart required" (515) was retried with growing waits for ever, even when the saved session was broken (24 refusals in a row). | WhatsApp never connected; the admin had to find "Link again". | 515 reconnects at once (normal right after a scan); after 4 in a row with a saved session, a fresh session starts by itself with a new QR code and a note to remove the old linked device. Chats are kept. |
| 38 | WhatsApp | Chats whose number WhatsApp hides (id "…@lid") could not be answered: the connector asked WhatsApp whether the id was a phone number ("273959438307349 is not on WhatsApp"). The Inbox also showed that id as "+number". | Replies to those customers failed. | Replies go to the hidden id directly; the Inbox shows "Hidden number", or the real number when WhatsApp tells it (kept from incoming messages). Phone numbers that are not on WhatsApp are still refused. |

| 39 | WhatsApp | Sending failed with WhatsApp's "bad-request" and the log said only that. Baileys 6.7 (in use) is now the "legacy" line; 7.x is maintained, with WhatsApp's newer handling of hidden numbers. | No way to see what WhatsApp refused, nor to try the current library. | The refused part of the request (WhatsApp's error code and attributes) is logged and kept on the message. `WA_BAILEYS=7` switches to Baileys 7.2 (installed alongside, same saved sessions); both versions pass the linking tests. A 408 counts as an unscanned QR code only when a code was shown (no network also gives 408). |

| 40 | Dashboard | Readings from Tally (Send from Tally) had no timeout or progress in the browser; "Retry" reloaded the page; a slower earlier answer could replace a later click's. The server log said nothing about slow or stuck Tally requests. | The list stayed on grey bars with no explanation. | Tally readings answer within 90 s or say why (Tally not open, busy in a voucher or message box); a "taking longer" note after 6 s; Retry reloads only the list; the latest click wins. The server logs each Tally request slower than 5 s, and each one that fails, with its name and time. |
| 41 | **Security** (access) | A member who holds the connector's licence in Licentic was switched back on by their own Licentic sign-in, even after an admin switched them off under Team. | An admin could not lock out such a member: their next sign-in undid it. | A member switched off under Team stays off and is told to ask the admin; only the admin switches them on again. Covered in `test-licensing.js`. |
| 42 | **Security** (limits) | The workspace portal took the visitor's address from the first entry of `X-Forwarded-For`, which the visitor can type. | Anyone could dodge the free-trial sign-up limit (5 per 15 min) and the per-address sign-in limit with a made-up header. | The gateway reads `X-Forwarded-For` from the right, only through trusted proxies (`src/proxies.js`, as the connector does). Covered in `test-workspaces.js`. |
| 43 | **Security** (Bridge download) | New: the dashboard's Bridge download carries a connection code, so the app connects by itself. A link that chose the address could hand out a genuine-looking Bridge that sends a client's Tally data to someone else's server. | Anyone with an account (a free trial) could make such a link. | The download embeds only a code made on this connector and still unused (else 410), and only this connector's own address (APP_URL, or the address the request came to), never one from the link. Covered in `test-bridge-setup.js`. |
| 44 | **Security** (Tally PC) | New: the Bridge changes Tally's `tally.ini` (add-on, XML port). | A wrong edit could stop Tally starting or load the add-on twice. | Only those lines change; the rest is kept byte for byte, with a copy of the original; only while Tally is closed; an add-on already loaded under any name is not added again; Program Files needs the user's own Windows permission (the Bridge never raises itself silently); not on shared servers. Covered in `test-bridge-setup.js`. |
| 45 | **Security** (Bridge download) | New: a code-signed Bridge can be offered (`data/bridge-signed/`), and the connection code is added to each download. | Adding bytes after a signed program breaks its signature; a stale signed copy could hold back updates. | With a signature the code goes inside the signature block (its two size fields grow; the signed bytes are unchanged), and Windows still says *Valid*; on PCs with the opt-in strict check (`EnableCertPaddingCheck`) the plain download is used. A signed copy older than the built one is never offered. Signing keys never touch the server (signed on a Windows PC with the CA's token or cloud tool). Covered in `test-exetag.js` (real signed node.exe, checked by Windows). |

Checked and found sound: Bridge pairing (random 8-character codes, one use, 30 minutes, 20 tries per visitor per 10 minutes; device tokens stored only as SHA-256), the job queue (jobs still *sending* after a crash go back to the queue), campaign recovery after a restart, SQL (parameters everywhere; the few built-in fragments use only ids from the database), password storage (bcrypt), reset links (SHA-256 of a 32-byte token, 30 minutes, one use), the add-on's file handling (only PDFs Tally wrote in the last 5 minutes, copied into the connector's own folder).

## Left as they are (worth a later look)

- **`fast-xml-parser` 4.x** (reads Tally's XML) has two moderate slow-down advisories (GHSA-474x-hrwr-fgx4, GHSA-7cfw-w2rf-f3jc), fixed only in 5.x. The XML comes only from the customer's own Tally (directly or through their Bridge), so the risk is low. 5.x was tried against `scripts/test-data`: it decodes Tally's `&#4;` markers (`&#4; Applicable`, `&#4; Any`) differently, so it should be tested against a real TallyPrime before upgrading.
- The dashboard keeps its session in the browser's `localStorage` and accepts `?token=` for file links. A Content-Security-Policy now limits what injected script could do; moving to an HttpOnly cookie would also need CSRF protection.
- `script-src` still allows inline scripts (the theme snippet in the pages and the Tally pop-up). Moving them into files would allow a strict CSP.
- `PATCH /users/:id` lets users change their own password without the current one. This is kept, because people who sign in with Licentic have no local password to type.
- No user can be deleted, only disabled, because messages keep a link to who sent them. Disabled users do not use a paid place.
