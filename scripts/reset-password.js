/* Set a new dashboard sign-in password, or add an admin (run it on the PC or server where the connector runs).
   ADMIN_EMAIL / ADMIN_PASSWORD in .env are used only once, to create the first admin, so changing them later
   does not change the password: use this instead.
     reset-password.bat                       (Windows: double-click)
     node scripts/reset-password.js [email]
   The connector can keep running; the new password works straight away. */
const path = require('path');
const readline = require('readline');

process.chdir(path.join(__dirname, '..')); // so .env and data/ are found wherever this is started from
const bcrypt = require('bcryptjs');
const db = require('../src/db');
const { passwordProblem } = require('../src/auth');

// One reader; answers kept in order, so lines typed or pasted quickly are never lost. The password is shown
// while typing (hiding it broke typing in some Windows terminals); the screen is cleared at the end.
const tty = !!process.stdin.isTTY;
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: tty });
const lines = []; let waiting = null;
rl.on('line', (l) => { if (waiting) { const w = waiting; waiting = null; w(l); } else lines.push(l); });
rl.on('close', () => { if (waiting) { const w = waiting; waiting = null; w(''); } });
function ask(question) {
  return new Promise((resolve) => {
    const done = (a) => resolve(String(a).trim());
    if (lines.length) { process.stdout.write(question + '\n'); return done(lines.shift()); }
    waiting = done;
    if (tty) { rl.setPrompt(question); rl.prompt(); } else process.stdout.write(question);
  });
}
const finish = (code, msg) => { if (msg) console.log(msg); rl.close(); process.exit(code); };

(async () => {
  const users = db.prepare('SELECT id, name, email, role, active FROM users ORDER BY role, id').all();
  console.log('\nDashboard users on this connector:');
  users.forEach((u) => console.log(`  ${u.email}  (${u.role}${u.active ? '' : ', disabled'})`));
  const admins = users.filter((u) => u.role === 'admin');
  const def = admins.length === 1 ? admins[0].email : '';

  const email = (process.argv[2] || (await ask(`\nEmail to reset${def ? ` (press Enter for ${def})` : ''}: `)) || def).trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return finish(1, `"${email}" is not an email address. Nothing changed.`);
  let u = db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(email);
  if (!u) {
    const yes = await ask(`\nThere is no user "${email}" on this connector. Add it as a new admin? (y/n): `);
    if (!/^y/i.test(yes)) return finish(1, 'Nothing changed.');
  }

  const p1 = await ask('New password (at least 8 characters, letters and numbers): ');
  const bad = passwordProblem(p1, email);
  if (bad) return finish(1, `${bad} Nothing changed.`);
  const p2 = await ask('Type the same password again: ');
  if (p1 !== p2) return finish(1, 'The two passwords are different. Nothing changed.');

  const hash = bcrypt.hashSync(p1, 10);
  if (u) db.prepare("UPDATE users SET password=?, active=1, must_change=0, pw_changed_at=datetime('now') WHERE id=?").run(hash, u.id);
  else {
    db.prepare("INSERT INTO users (name,email,password,role) VALUES (?,?,?,'admin')").run(email.split('@')[0], email.toLowerCase(), hash);
    u = { email: email.toLowerCase() };
  }
  if (tty) console.clear(); // do not leave the password on the screen
  finish(0, `\nDone. Sign in to the dashboard with ${u.email} and the new password.\n`);
})().catch((e) => finish(1, 'Could not reset the password: ' + e.message));
