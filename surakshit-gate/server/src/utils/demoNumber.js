// The demo data uses made-up parent numbers 90000XXXXX (see seed.js). Never spend WhatsApp/SMS credit on them.
// Set SKIP_DEMO_NUMBERS=0 to switch this off (e.g. if a real parent's number starts with 90000).
const isDemoNumber = (n) => process.env.SKIP_DEMO_NUMBERS !== '0' && /^90000\d{5}$/.test(String(n || '').replace(/\D/g, '').slice(-10));
module.exports = { isDemoNumber };
