// Sends an OTP to a mobile: WhatsApp first (apitxt AUTHENTICATION template "otp"), SMS (apitxt sendOTP) as backup.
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

/** -> { channel: 'whatsapp' | 'sms', requestId } | { skipped: true } ; throws OtpSendError (numberProblem) */
async function sendOtpCode(mobile, otp, { student = null } = {}) {
  const to = String(mobile || '').replace(/\D/g, '').slice(-10);
  const tpl = await waOtpTemplate();
  let waError = null;
  if (tpl) {
    const { blockReason } = require('./notify');
    const why = blockReason(to);
    if (!why) {
      const msg = await Message.create({ to, student, kind: 'otp', text: 'OTP (hidden)', provider: 'apitxt', channels: [`whatsapp:${tpl.name}`], status: 'queued' });
      try {
        const r = await apitxtwa.send({ to, name: tpl.name, lang: tpl.lang, params: [String(otp)], urlButtons: [String(otp)] });
        msg.providerId = r.requestId;
        msg.sentTo = `91${to}`;
        msg.status = 'sent';
        msg.sentAt = new Date();
        await msg.save();
        return { channel: 'whatsapp', requestId: r.requestId };
      } catch (e) {
        waError = e;
        msg.status = 'failed';
        msg.error = String(e.message).slice(0, 200);
        msg.failedAt = new Date();
        await msg.save();
      }
    }
  }
  if (!sms.enabled()) {
    if (waError) throw Object.assign(new OtpSendError(waError.message), { numberProblem: waError.numberProblem });
    if (tpl) return { skipped: true }; // test mode / demo number
    throw new OtpSendError('OTP service not set up (WhatsApp OTP template or APITXT_AUTHKEY)');
  }
  try {
    const r = await sms.sendOtp(to, otp);
    if (r.skipped) return { skipped: true };
    return { channel: 'sms', requestId: r.requestId };
  } catch (e) {
    throw Object.assign(new OtpSendError(e.message), { numberProblem: e.numberProblem || waError?.numberProblem });
  }
}

/** can any OTP be sent at all? */
async function otpReady() {
  return Boolean(sms.enabled() || (await waOtpTemplate()));
}

module.exports = { sendOtpCode, otpReady, OtpSendError };
