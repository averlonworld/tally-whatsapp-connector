/**
 * Can this machine reach WhatsApp? Same check as the "Check connection" button on the dashboard's WhatsApp card.
 * Nothing is linked and nothing is sent.
 *
 *   docker exec tally-whatsapp-connector node scripts/check-whatsapp.js
 *   node scripts/check-whatsapp.js            (Windows install, in the connector folder)
 */
require('../src/wacheck').run().then((r) => {
  for (const s of r.steps) console.log(`${s.ok ? 'OK    ' : 'FAILED'}  ${s.name}${s.detail ? '  ' + s.detail : ''}`);
  console.log('\n' + r.summary);
  process.exit(r.ok ? 0 : 1);
}).catch((e) => { console.log('FAILED ', e.message); process.exit(1); });
