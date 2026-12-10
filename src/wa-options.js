/**
 * How the connector introduces itself to WhatsApp. Shared by the real sessions (whatsapp.js) and "Check connection"
 * (wacheck.js), so the check tests exactly what the sessions use.
 *
 * Browser: shows as "Tally Connector" in the phone's Linked devices. It must not name Windows or Mac OS: with
 * syncFullHistory Baileys then announces the desktop app (WIN32 / DARWIN), and since late 2026 WhatsApp cuts those
 * connections before the QR code or login ("Connection Terminated", 428). As a browser, full history still comes.
 */
const BROWSER = ['Tally Connector', 'Chrome', '1.0'];

const socketOptions = () => ({
  browser: BROWSER,
  printQRInTerminal: false,
  markOnlineOnConnect: false,
  // the whole chat history (groups included) when a number is linked; without these Baileys imports none of it
  syncFullHistory: true,
  shouldSyncHistoryMessage: () => true,
});

module.exports = { socketOptions, BROWSER };
