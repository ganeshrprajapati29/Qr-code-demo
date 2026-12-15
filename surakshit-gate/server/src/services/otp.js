// Shared OTP helper (staff login, parent number check): random, hashed, short-lived, single use, limited tries.
const bcrypt = require('bcryptjs');
const HttpError = require('../utils/httpError');
const { randomDigits } = require('../utils/crypto');
const { sendOtpCode, otpReady } = require('./otpSend');

const TTL_MIN = 5;
const MAX_TRIES = 5;
const RESEND_SEC = 45;

// fields: { hash, exp, tries, sentAt } property names on the document
async function issue(doc, f, mobile, len = 6) {
  if (!(await otpReady())) throw new HttpError(503, 'OTP सेवा सेट नहीं है');
  if (f.sentAt && doc[f.sentAt] && Date.now() - doc[f.sentAt] < RESEND_SEC * 1000) throw new HttpError(429, 'थोड़ी देर बाद नया OTP माँगें', { reason: 'OTP_WAIT' });
  const otp = randomDigits(len);
  let channel = 'sms';
  try {
    const r = await sendOtpCode(mobile, otp);
    if (r.skipped) throw new HttpError(400, 'टेस्ट मोड: OTP सिर्फ टेस्ट नंबर पर जाता है', { reason: 'SMS_TEST_MODE' });
    channel = r.channel;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, e.numberProblem ? 'यह मोबाइल नंबर सही नहीं है' : 'OTP नहीं जा सका, दोबारा कोशिश करें', { reason: 'OTP_FAILED' });
  }
  doc[f.hash] = await bcrypt.hash(otp, 8);
  doc[f.exp] = new Date(Date.now() + TTL_MIN * 60000);
  doc[f.tries] = 0;
  if (f.sentAt) doc[f.sentAt] = new Date();
  await doc.save();
  return { ttlMin: TTL_MIN, channel };
}

async function check(doc, f, otp) {
  if (typeof otp !== 'string' || !/^\d{4,8}$/.test(otp)) throw new HttpError(400, 'OTP के अंक डालें');
  if (!doc[f.hash] || !doc[f.exp] || doc[f.exp] < new Date()) throw new HttpError(410, 'OTP का समय खत्म हो गया, नया OTP माँगें', { reason: 'OTP_EXPIRED' });
  if (doc[f.tries] >= MAX_TRIES) throw new HttpError(423, 'बहुत बार गलत OTP। नया OTP माँगें।', { reason: 'OTP_LOCKED' });
  if (!(await bcrypt.compare(otp, doc[f.hash]))) {
    doc[f.tries] += 1;
    await doc.save();
    throw new HttpError(400, 'OTP गलत है', { reason: 'WRONG_OTP', left: MAX_TRIES - doc[f.tries] });
  }
  doc[f.hash] = ''; // single use
  doc[f.exp] = null;
  doc[f.tries] = 0;
  await doc.save();
}

module.exports = { issue, check, TTL_MIN };
