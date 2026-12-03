// Sample data so the connector can be demoed without Tally running (TALLY_MOCK=true)
const ledgers = [
  { name: 'Sharma Traders', group: 'Sundry Debtors', phone: '919876543210', email: 'accounts@sharma.in', gstin: '27AAACS1234A1Z5', address: 'MG Road, Pune', openingBalance: -15000, closingBalance: -64560 },
  { name: 'Gupta Enterprises', group: 'Sundry Debtors', phone: '919812345678', email: '', gstin: '', address: 'Karol Bagh, Delhi', openingBalance: 0, closingBalance: -23600 },
  { name: 'Mehta Suppliers', group: 'Sundry Creditors', phone: '919900112233', email: 'mehta@supply.in', gstin: '24AABCM9876B1Z2', address: 'Ring Road, Surat', openingBalance: 10000, closingBalance: 69000 },
];
const vouchers = [
  { date: '2026-11-20', number: 'INV-101', type: 'Sales', party: 'Sharma Traders', narration: 'Being goods sold', reference: '',
    items: [{ name: 'LED Bulb 9W', qty: '200 Nos', rate: '120/Nos', amount: 24000 }, { name: 'Ceiling Fan', qty: '10 Nos', rate: '1800/Nos', amount: 18000 }],
    taxes: [{ name: 'CGST @9%', amount: 3780 }, { name: 'SGST @9%', amount: 3780 }], total: 49560 },
  { date: '2026-11-25', number: 'INV-102', type: 'Sales', party: 'Gupta Enterprises', narration: '', reference: '',
    items: [{ name: 'Extension Board', qty: '50 Nos', rate: '400/Nos', amount: 20000 }],
    taxes: [{ name: 'IGST @18%', amount: 3600 }], total: 23600 },
  { date: '2026-11-28', number: 'PO-55', type: 'Purchase Order', party: 'Mehta Suppliers', narration: 'Deliver by 10 Dec', reference: '',
    items: [{ name: 'Copper Wire 1.5mm', qty: '50 Coil', rate: '1000/Coil', amount: 50000 }],
    taxes: [{ name: 'IGST @18%', amount: 9000 }], total: 59000 },
  { date: '2026-11-30', number: 'SO-12', type: 'Sales Order', party: 'Sharma Traders', narration: '', reference: '',
    items: [{ name: 'LED Bulb 9W', qty: '500 Nos', rate: '115/Nos', amount: 57500 }],
    taxes: [{ name: 'CGST @9%', amount: 5175 }, { name: 'SGST @9%', amount: 5175 }], total: 67850 },
];
function ledgerStatement(name) {
  const l = ledgers.find((x) => x.name === name) || { name, openingBalance: 0 };
  let bal = l.openingBalance;
  const rows = [
    { date: '2026-11-05', type: 'Receipt', number: 'RC-9', narration: 'NEFT received', debit: 0, credit: 0 },
    ...vouchers.filter((v) => v.party === name && ['Sales', 'Purchase'].includes(v.type))
      .map((v) => ({ date: v.date, type: v.type, number: v.number, narration: v.narration, debit: v.type === 'Sales' ? v.total : 0, credit: v.type === 'Purchase' ? v.total : 0 })),
  ].map((r) => { bal += r.credit - r.debit; return { ...r, balance: bal }; });
  return { ledger: l, from: '2026-04-01', to: '2026-12-03', opening: l.openingBalance, rows, closing: bal };
}
const balanceSheet = {
  asOn: '2026-12-03',
  liabilities: [{ name: 'Capital Account', amount: 500000 }, { name: 'Current Liabilities', amount: 169000 }, { name: 'Profit & Loss A/c', amount: 121160 }],
  assets: [{ name: 'Fixed Assets', amount: 350000 }, { name: 'Current Assets', amount: 440160 }],
};
const profitLoss = {
  from: '2026-04-01', to: '2026-12-03',
  income: [{ name: 'Sales Accounts', amount: 845000 }, { name: 'Indirect Incomes', amount: 12000 }],
  expenses: [{ name: 'Purchase Accounts', amount: 610000 }, { name: 'Direct Expenses', amount: 45000 }, { name: 'Indirect Expenses', amount: 80840 }],
  netProfit: 121160,
};
module.exports = { ledgers, vouchers, ledgerStatement, balanceSheet, profitLoss };
