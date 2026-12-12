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
users paid = WhatsApp numbers paid × LICENTIC_USERS_PER_NUMBER (default 1)
           + extra users of the "dashboard-users" add-on (its limit − 1 included)
           (at least a total named on the licence: maxUsers / seats)
```

Examples:
- Licence assigned with `user-limit` 5 → 5 numbers, **5 users**.
- Checkout with 2 numbers and the *Users* add-on at 3 → 2 numbers, **2 + 2 = 4 users**.
- 1 number, no add-on → 1 user.

Order of the paid places: the licence owner, then admins, then the oldest members. A member beyond the plan cannot sign in. An admin beyond the plan gets only Subscription, Team and Support, to sort it out.

## Selling a licence: the steps

1. In Licentic, assign the licence to the customer's email: `user-limit` = number of WhatsApp numbers (each includes one user). Add the `dashboard-users` add-on for extra users.
2. The customer opens their connector and signs in with **that Licentic email and password**. They are the admin, the plan is active and the default admin is switched off.
3. They add their team under **Team → Add member**, up to the users paid for.
4. When they buy more users or numbers in the Licentic portal, **Subscription → Check again** picks them up (the automatic check runs every 6 hours).

## Security notes

- Licentic is asked to check a password only for the licence owner's email, or on a brand-new connector (no admin has chosen their own password and no owner is recorded). An installed connector cannot be claimed by another Licentic customer, even one with a valid licence.
- Signing out of Licentic on the Subscription page keeps the recorded owner. An admin changes the owner by signing in to another Licentic account there.
- The wrong-password limits (5 per email per address, 30 per address, in 15 minutes) also apply to Licentic sign-ins.

## Left as they are (worth a later look)

- `PATCH /users/:id` lets users change their own password without the current one. This is kept, because licence owners who sign in with Licentic have no local password to type.
- The TDL key (`TDL_KEY`) is compared with a plain string comparison.
- No user can be deleted, only disabled, because messages keep a link to who sent them. Disabled users do not use a paid place.
