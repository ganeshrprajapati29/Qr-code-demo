// apitxt.com SMS gateway
//  sendOTP:  GET https://apitxt.com/api/sendOTP?authkey=&mobile=<10 digits>&otp=<digits>
//            -> {"status":"success","message":"Sms OTP Sent Successfully","data":{"request_id":"SMS-OTP-…","mobile":"91…"}}
//            -> {"status":"error","message":"Invalid receiver 123","code":400}
//  sendMsg:  GET https://apitxt.com/api/sendMsg?authkey=&mobiles=&message=&sender=&route=1|4&template_id=&pe_id=
//            (DLT: the text must match the registered template exactly)
const config = require('../config');

const state = { lastError: '', lastOkAt: null, sent: 0 };
const enabled = () => Boolean(config.sms.key);
const dltReady = (kind) => Boolean(enabled() && config.sms.sender && ['1', '4'].includes(String(config.sms.route)) && config.sms.peId && config.sms.templates[kind]);

class SmsError extends Error {}

async function call(path, params) {
  const qs = new URLSearchParams({ authkey: config.sms.key, ...params });
  let res;
  try {
    res = await fetch(`${config.sms.base}/api/${path}?${qs}`, { signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw Object.assign(new SmsError(`SMS: ${e.cause?.code || e.message}`), { network: true });
  }
  const data = await res.json().catch(() => ({}));
  if (data.status !== 'success') {
    const msg = data.errors?.map((x) => x.message).join(', ') || data.message || `HTTP ${res.status}`;
    const e = new SmsError(`SMS: ${msg}`);
    e.numberProblem = /invalid receiver|invalid mobile/i.test(msg);
    state.lastError = e.message;
    throw e;
  }
  state.lastError = '';
  state.lastOkAt = new Date();
  state.sent += 1;
  return data;
}

// test mode: only the test number gets SMS (no cost / no SMS to fake parents)
function blockedByTestMode(mobile) {
  if (require('../utils/demoNumber').isDemoNumber(mobile)) return true; // made-up demo number
  return Boolean(config.sms.testTo && config.sms.testTo !== mobile);
}

/** sendOtp('9876543210', '1234') -> { requestId, mobile } ; throws SmsError */
async function sendOtp(mobile, otp) {
  if (!enabled()) throw new SmsError('SMS gateway not set up (APITXT_AUTHKEY)');
  if (!/^[6-9]\d{9}$/.test(mobile)) throw Object.assign(new SmsError('SMS: invalid mobile'), { numberProblem: true });
  if (!/^\d{4,8}$/.test(String(otp))) throw new SmsError('SMS: OTP must be 4-8 digits');
  if (blockedByTestMode(mobile)) return { skipped: true, mobile };
  const d = await call('sendOTP', { mobile, otp: String(otp) });
  return { requestId: d.data?.request_id || null, mobile: d.data?.mobile || mobile };
}

/** sendMsg(['98…'], text, kind) -> { requestId } ; needs DLT sender/route/pe_id/template for that kind */
async function sendMsg(mobiles, message, kind) {
  if (!dltReady(kind)) throw new SmsError(`SMS: DLT template for "${kind}" not set up`);
  const list = mobiles.filter((m) => !blockedByTestMode(m));
  if (!list.length) return { skipped: true };
  const d = await call('sendMsg', { mobiles: list.join(','), message, sender: config.sms.sender, route: String(config.sms.route), template_id: config.sms.templates[kind], pe_id: config.sms.peId });
  return { requestId: d.data?.request_id || d.request_id || null };
}

function status() {
  return { enabled: enabled(), testTo: config.sms.testTo, dlt: Object.fromEntries(Object.keys(config.sms.templates).map((k) => [k, dltReady(k)])), lastError: state.lastError, lastOkAt: state.lastOkAt, sent: state.sent };
}

module.exports = { enabled, dltReady, sendOtp, sendMsg, status, state, SmsError };
