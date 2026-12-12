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
    // auto = Telegram for parents who joined the bot, else WhatsApp Cloud API if set up, else manual WhatsApp queue for the office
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
  // Twilio WhatsApp (text + photo). TWILIO_TEST_TO sends EVERY parent message to one test number.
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
    },
  },
  twilio: {
    sid: process.env.TWILIO_ACCOUNT_SID || '',
    token: process.env.TWILIO_AUTH_TOKEN || '',
    from: process.env.TWILIO_WHATSAPP_FROM || '', // e.g. whatsapp:+14155238886 (sandbox) or your approved sender
    testTo: process.env.TWILIO_TEST_TO || '', // e.g. whatsapp:+919050735382
    // senders that only accept templates (error 21654): use these Content SIDs; empty = create them automatically
    contentText: process.env.TWILIO_CONTENT_SID_TEXT || '', // template body "{{1}}"
    contentMedia: process.env.TWILIO_CONTENT_SID_MEDIA || '', // body "{{1}}", media "<PUBLIC_URL>/api/public/m/{{2}}"
    contentBase: (process.env.TWILIO_CONTENT_API || 'https://content.twilio.com').replace(/\/+$/, ''),
    apiBase: (process.env.TWILIO_API_BASE || 'https://api.twilio.com').replace(/\/+$/, ''),
  },
  // signs short-lived public photo links (Twilio downloads the child's photo from this link)
  mediaSecret: process.env.MEDIA_SECRET || require('crypto').randomBytes(32).toString('hex'),
  telegram: {
    token: process.env.TELEGRAM_BOT_TOKEN || '',
    apiBase: (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, ''),
    polling: process.env.TELEGRAM_POLLING !== 'off',
  },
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
