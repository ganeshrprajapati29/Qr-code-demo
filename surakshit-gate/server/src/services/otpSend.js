// Sends an OTP to a mobile on WhatsApp (apitxt AUTHENTICATION template "otp", when set) AND by SMS (apitxt sendOTP).
// The OTP itself is never stored in the message log.
const config = require('../config');
const Message = require('../models/Message');
const Setting = require('../models/Setting');
const sms = require('./sms');
const apitxtwa = require('./notify/apitxtwa');

class OtpSendError extends Error {}

async function waOtpTemplate() {
  if (config.messages.provider === 'demo' || !apitxtwa.enabled()) return null;
  const { waTemplates } = require('./notify');
  const t = waTemplates(await Setting.get()).otp;
  return t.name ? t : null;
}

/** -> { channel: 'whatsapp+sms' | 'whatsapp' | 'sms', requestId } | { skipped: true } ; throws OtpSendError (numberProblem) */
async function sendOtpCode(mobile, otp, { student = null } = {}) {
  const to = String(mobile || '').replace(/\D/g, '').slice(-10);
  const tpl = await waOtpTemplate();
  if (!tpl && !sms.enabled()) throw new OtpSendError('OTP service not set up (WhatsApp OTP template or APITXT_AUTHKEY)');
  let wa = null;
  let waError = null;
  let waSkipped = !tpl;
  if (tpl) {
    const { blockReason } = require('./notify');
    if (blockReason(to)) waSkipped = true; // test mode / made-up demo number
    else {
      const msg = await Message.create({ to, student, kind: 'otp', text: 'OTP (hidden)', provider: 'apitxt', channels: [`whatsapp:${tpl.name}`], status: 'queued' });
      try {
        wa = await apitxtwa.send({ to, name: tpl.name, lang: tpl.lang, params: [String(otp)], urlButtons: [String(otp)] });
        Object.assign(msg, { providerId: wa.requestId, sentTo: `91${to}`, status: 'sent', sentAt: new Date() });
      } catch (e) {
        waError = e;
        Object.assign(msg, { status: 'failed', error: String(e.message).slice(0, 200), failedAt: new Date() });
      }
      await msg.save();
    }
  }
  // the same OTP also goes by SMS (works without internet / WhatsApp)
  let sm = null;
  let smError = null;
  let smSkipped = !sms.enabled();
  if (sms.enabled()) {
    try {
      sm = await sms.sendOtp(to, otp);
      if (sm.skipped) { smSkipped = true; sm = null; }
    } catch (e) {
      smError = e;
    }
  }
  if (wa && sm) return { channel: 'whatsapp+sms', requestId: wa.requestId };
  if (wa) return { channel: 'whatsapp', requestId: wa.requestId };
  if (sm) return { channel: 'sms', requestId: sm.requestId };
  if (waSkipped && smSkipped) return { skipped: true };
  const err = smError || waError;
  throw Object.assign(new OtpSendError(err.message), { numberProblem: Boolean(smError?.numberProblem || waError?.numberProblem) });
}

/** can any OTP be sent at all? */
async function otpReady() {
  return Boolean(sms.enabled() || (await waOtpTemplate()));
}

module.exports = { sendOtpCode, otpReady, OtpSendError };
