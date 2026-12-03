require('dotenv').config();
const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
module.exports = {
  port: num(process.env.PORT, 3500),
  jwtSecret: process.env.JWT_SECRET || 'change-me',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@local',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
  tally: {
    url: process.env.TALLY_URL || 'http://localhost:9000',
    company: process.env.TALLY_COMPANY || '',
    mock: String(process.env.TALLY_MOCK).toLowerCase() === 'true',
  },
  business: {
    name: process.env.BUSINESS_NAME || 'My Business',
    gstin: process.env.BUSINESS_GSTIN || '',
    upiId: process.env.BUSINESS_UPI_ID || '',
    upiName: process.env.BUSINESS_UPI_NAME || process.env.BUSINESS_NAME || 'Business',
  },
  razorpay: { keyId: process.env.RAZORPAY_KEY_ID || '', keySecret: process.env.RAZORPAY_KEY_SECRET || '' },
  pricing: {
    text: num(process.env.COST_TEXT, 0.1),
    document: num(process.env.COST_DOCUMENT, 0.25),
    lowBalance: num(process.env.LOW_BALANCE_ALERT, 50),
  },
  dataDir: require('path').join(__dirname, '..', 'data'),
};
