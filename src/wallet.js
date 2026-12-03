const db = require('./db');
const settings = require('./settings');
const pricing = () => settings.get('pricing');

const balance = () => db.prepare('SELECT balance_after b FROM wallet_tx ORDER BY id DESC LIMIT 1').get()?.b || 0;

function costFor(kind) {
  return Number(kind === 'document' ? pricing().document : pricing().text);
}

function canAfford(kind) {
  return balance() >= costFor(kind);
}

function debit(kind, messageId, userId) {
  const amount = costFor(kind);
  const after = +(balance() - amount).toFixed(2);
  db.prepare('INSERT INTO wallet_tx (type,amount,balance_after,note,message_id,user_id) VALUES (?,?,?,?,?,?)')
    .run('debit', amount, after, `${kind} message`, messageId, userId || null);
  db.prepare('UPDATE messages SET cost=? WHERE id=?').run(amount, messageId);
  return { amount, balance: after, low: after < Number(pricing().lowBalance) };
}

function recharge(amount, userId, note = 'Wallet recharge') {
  amount = Number(amount);
  if (!(amount > 0)) throw new Error('Invalid amount');
  const after = +(balance() + amount).toFixed(2);
  db.prepare('INSERT INTO wallet_tx (type,amount,balance_after,note,user_id) VALUES (?,?,?,?,?)')
    .run('credit', amount, after, note, userId || null);
  return after;
}

function summary() {
  const usage = db.prepare(`
    SELECT date(created_at) day, COUNT(*) messages, ROUND(SUM(amount),2) spent
    FROM wallet_tx WHERE type='debit' AND created_at >= date('now','-30 day')
    GROUP BY day ORDER BY day`).all();
  const byKind = db.prepare(`
    SELECT m.kind, COUNT(*) count, ROUND(SUM(m.cost),2) cost
    FROM messages m WHERE m.direction='out' GROUP BY m.kind`).all();
  const tx = db.prepare('SELECT * FROM wallet_tx ORDER BY id DESC LIMIT 100').all();
  return { balance: balance(), pricing: pricing(), usage, byKind, transactions: tx };
}

module.exports = { balance, costFor, canAfford, debit, recharge, summary };
