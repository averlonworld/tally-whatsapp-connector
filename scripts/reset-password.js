/* Set a new dashboard sign-in password (run it on the PC or server where the connector runs).
   ADMIN_EMAIL / ADMIN_PASSWORD in .env are used only once, to create the first admin, so changing them later
   does not change the password: use this instead.
     reset-password.bat            (Windows: double-click)
     node scripts/reset-password.js [email]
   The connector can keep running; the new password works straight away. */
const path = require('path');
const readline = require('readline');

process.chdir(path.join(__dirname, '..')); // so .env and data/ are found wherever this is started from
const bcrypt = require('bcryptjs');
const db = require('../src/db');

// one reader, lines kept in order (typed or pasted all at once), so no answer is lost
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
let muted = false;
rl._writeToOutput = (s) => { if (!muted) rl.output.write(s); }; // hide what is typed for passwords
const lines = []; let waiting = null;
rl.on('line', (l) => { if (waiting) { const w = waiting; waiting = null; w(l); } else lines.push(l); });
rl.on('close', () => { if (waiting) { const w = waiting; waiting = null; w(''); } });
function ask(question, hidden = false) {
  process.stdout.write(question); muted = hidden;
  return new Promise((resolve) => {
    const done = (a) => { muted = false; if (hidden) process.stdout.write('\n'); resolve(String(a).trim()); };
    if (lines.length) done(lines.shift()); else waiting = done;
  });
}
const finish = (code, msg) => { if (msg) console.log(msg); rl.close(); process.exit(code); };

(async () => {
  const users = db.prepare('SELECT id, name, email, role, active FROM users ORDER BY role, id').all();
  console.log('\nDashboard users on this connector:');
  users.forEach((u) => console.log(`  ${u.email}  (${u.role}${u.active ? '' : ', disabled'})`));
  const admins = users.filter((u) => u.role === 'admin');
  const def = admins.length === 1 ? admins[0].email : '';

  const email = process.argv[2] || (await ask(`\nEmail to reset${def ? ` [${def}]` : ''}: `)) || def;
  const u = db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(email.trim());
  if (!u) return finish(1, `\nNo user with the email "${email}". Use one of the emails listed above.`);

  const p1 = await ask('New password (at least 6 characters, not shown while typing): ', true);
  if (p1.length < 6) return finish(1, 'Too short, nothing changed.');
  const p2 = await ask('Type it again: ', true);
  if (p1 !== p2) return finish(1, 'The two passwords are different, nothing changed.');

  db.prepare('UPDATE users SET password=?, active=1 WHERE id=?').run(bcrypt.hashSync(p1, 10), u.id);
  finish(0, `\nDone. Sign in to the dashboard with ${u.email} and the new password.\n`);
})().catch((e) => finish(1, 'Could not reset the password: ' + e.message));
