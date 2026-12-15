const path = require('path');
require('dotenv').config({ quiet: true });

const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== undefined ? Number(v) : d);

const config = {
  env: process.env.NODE_ENV || 'development',
  port: num(process.env.PORT, 5070),
  host: process.env.HOST || '127.0.0.1',
  mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/surakshit_gate',
  // public base URL used inside parent links, e.g. https://gate.72-60-110-25.sslip.io
  publicUrl: (process.env.PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  clientDist: process.env.CLIENT_DIST || '',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data')),
  timeZone: 'Asia/Kolkata',
  cookieSecure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : (process.env.PUBLIC_URL || '').startsWith('https://'),
  sessionHours: num(process.env.SESSION_HOURS, 12),
  backupKeep: num(process.env.BACKUP_KEEP, 14),
  schedulerEnabled: process.env.SCHEDULER !== 'off',

  messages: {
    // demo = nothing real is sent (demo phone screen)
    // auto = WhatsApp templates via apitxt; if a send is not possible the message waits in the office WhatsApp queue
    provider: process.env.MESSAGE_PROVIDER || 'demo',
    demoDeliverMs: num(process.env.DEMO_DELIVER_MS, 800),
  },
  // apitxt.com SMS: sendOTP (OTP SMS) and sendMsg (DLT template SMS)
  sms: {
    key: process.env.APITXT_AUTHKEY || '',
    base: (process.env.APITXT_BASE || 'https://apitxt.com').replace(/\/+$/, ''),
    testTo: (process.env.SMS_TEST_TO || '').replace(/\D/g, '').slice(-10), // only this number gets SMS (testing)
    // DLT details for sendMsg (needed only for non-OTP SMS)
    sender: process.env.APITXT_SENDER || '',
    route: process.env.APITXT_ROUTE || '',
    peId: process.env.APITXT_PE_ID || '',
    templates: {
      arrival: process.env.APITXT_TPL_ARRIVAL || '',
      exit: process.env.APITXT_TPL_EXIT || '',
      absent: process.env.APITXT_TPL_ABSENT || '',
      pickup_done: process.env.APITXT_TPL_PICKUP_DONE || '',
    },
  },
  // apitxt WhatsApp (Meta Cloud API templates) — same APITXT_AUTHKEY as SMS
  apitxtWa: {
    project: process.env.APITXT_WA_PROJECT || '', // project_ref_id, e.g. PROJ_xxxxxxxxxxxx
    // test mode: ONLY these numbers get WhatsApp (comma separated, e.g. 9876543210,9123456780); empty = real parents
    testTo: (process.env.APITXT_WA_TEST_TO || process.env.SMS_TEST_TO || '').split(',').map((x) => x.replace(/\D/g, '').slice(-10)).filter((x) => x.length === 10).join(','),
    // starting template names (can be changed later in Settings without a restart)
    // value "name" or "name:lang", e.g. APITXT_WA_TPL_ARRIVAL=school:en_US
    templates: {
      arrivalPhoto: process.env.APITXT_WA_TPL_ARRIVAL_PHOTO || '',
      arrival: process.env.APITXT_WA_TPL_ARRIVAL || '',
      status: process.env.APITXT_WA_TPL_STATUS || '',
      pickupDone: process.env.APITXT_WA_TPL_PICKUP_DONE || '',
      // AUTHENTICATION template, body {{1}} = OTP (login OTP + parent number check)
      otp: process.env.APITXT_WA_TPL_OTP || '',
    },
  },
  // signs short-lived public photo links (WhatsApp downloads the child's photo from this link)
  mediaSecret: process.env.MEDIA_SECRET || require('crypto').randomBytes(32).toString('hex'),
  whatsapp: {
    token: process.env.WA_TOKEN || '',
    phoneNumberId: process.env.WA_PHONE_NUMBER_ID || '',
    apiVersion: process.env.WA_API_VERSION || 'v21.0',
    appSecret: process.env.WA_APP_SECRET || '',
    verifyToken: process.env.WA_VERIFY_TOKEN || '',
    lang: process.env.WA_TEMPLATE_LANG || 'hi',
    langEn: process.env.WA_TEMPLATE_LANG_EN || 'en',
    templates: {
      arrival: process.env.WA_TPL_ARRIVAL || 'gate_arrival',
      exit: process.env.WA_TPL_EXIT || 'gate_exit',
      pickup_request: process.env.WA_TPL_PICKUP || 'pickup_request',
      pickup_done: process.env.WA_TPL_PICKUP_DONE || 'pickup_done',
      alert: process.env.WA_TPL_ALERT || 'gate_alert',
      absent: process.env.WA_TPL_ABSENT || 'gate_absent',
    },
  },
};

config.dirs = {
  uploads: path.join(config.dataDir, 'uploads'),
  students: path.join(config.dataDir, 'uploads', 'students'),
  pickups: path.join(config.dataDir, 'uploads', 'pickups'),
  backups: path.join(config.dataDir, 'backups'),
};

module.exports = config;
