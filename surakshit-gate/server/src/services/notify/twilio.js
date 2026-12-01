// Twilio WhatsApp: sends a text message, optionally with a photo (media_url).
// Twilio downloads the photo itself from the public HTTPS link, so we pass a signed link, not a file.
// Some senders (new Twilio WhatsApp trial / production senders) accept only templates (error 21654):
// then the same text is sent through a Content template "{{1}}" (+ photo "{{2}}"), created automatically.
const crypto = require('crypto');
const config = require('../../config');

const enabled = () => Boolean(config.twilio.sid && config.twilio.token && config.twilio.from);
const waAddress = (phone10) => `whatsapp:+91${phone10}`;
const auth = () => 'Basic ' + Buffer.from(`${config.twilio.sid}:${config.twilio.token}`).toString('base64');
const state = { needsTemplate: false, contentText: '', contentMedia: {}, lastError: '' };

class TwilioError extends Error {}
function fail(data, status) {
  const e = new TwilioError(`Twilio ${data.code || status}: ${data.message || 'send failed'}`);
  e.code = data.code;
  e.numberProblem = [21211, 21614, 63003].includes(data.code); // invalid / not a WhatsApp number
  return e;
}

async function post(form) {
  const res = await fetch(`${config.twilio.apiBase}/2010-04-01/Accounts/${config.twilio.sid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: auth(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw fail(data, res.status);
  return data;
}

// create (once) a Content template; reused afterwards
async function createContent(name, types, variables) {
  const res = await fetch(`${config.twilio.contentBase}/v1/Content`, {
    method: 'POST',
    headers: { Authorization: auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ friendly_name: name, language: 'en', variables, types }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.sid) throw fail({ code: data.code || res.status, message: `template: ${data.message || 'could not create'}` }, res.status);
  return data.sid;
}

async function templateFor(withMedia) {
  if (!withMedia) {
    if (config.twilio.contentText) return config.twilio.contentText;
    state.contentText ||= await createContent('surakshit_gate_text_v1', { 'twilio/text': { body: '{{1}}' } }, { 1: 'message' });
    return state.contentText;
  }
  if (config.twilio.contentMedia) return config.twilio.contentMedia;
  const base = `${config.publicUrl}/api/public/m/`;
  const key = crypto.createHash('sha1').update(base).digest('hex').slice(0, 8);
  state.contentMedia[base] ||= await createContent(`surakshit_gate_photo_${key}`, { 'twilio/media': { body: '{{1}}', media: [`${base}{{2}}`] } }, { 1: 'message', 2: 'students/0/x/photo.jpg' });
  return state.contentMedia[base];
}

/**
 * sendWhatsApp({ to, body, mediaUrl, statusCallback }) -> { sid, status, to, template }
 * to: 'whatsapp:+91XXXXXXXXXX'. If TWILIO_TEST_TO is set, the message goes there instead.
 */
async function sendWhatsApp({ to, body, mediaUrl, statusCallback }) {
  if (!enabled()) throw new Error('Twilio is not set up (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_WHATSAPP_FROM)');
  const dest = config.twilio.testTo || to;
  const text = String(body).slice(0, 1024);
  const base = () => {
    const f = new URLSearchParams({ From: config.twilio.from, To: dest });
    if (statusCallback) f.append('StatusCallback', statusCallback);
    return f;
  };
  const viaTemplate = async () => {
    const mediaPath = mediaUrl && mediaUrl.startsWith(`${config.publicUrl}/api/public/m/`) ? mediaUrl.slice(`${config.publicUrl}/api/public/m/`.length) : null;
    const f = base();
    f.append('ContentSid', await templateFor(Boolean(mediaPath)));
    f.append('ContentVariables', JSON.stringify(mediaPath ? { 1: text, 2: mediaPath } : { 1: text }));
    return post(f);
  };
  let data;
  if (state.needsTemplate || config.twilio.contentText) {
    data = await viaTemplate();
  } else {
    try {
      const f = base();
      f.append('Body', text);
      if (mediaUrl) f.append('MediaUrl', mediaUrl);
      data = await post(f);
    } catch (e) {
      if (e.code !== 21654) throw e; // 21654 = "ContentSid Required": this sender wants templates
      state.needsTemplate = true;
      data = await viaTemplate();
    }
  }
  state.lastError = '';
  return { sid: data.sid, status: data.status, to: dest, template: state.needsTemplate };
}

// X-Twilio-Signature: base64(HMAC-SHA1(authToken, fullUrl + each POST param name+value, sorted by name))
function validSignature(url, params, signature) {
  if (!config.twilio.token || typeof signature !== 'string') return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', config.twilio.token).update(Buffer.from(data, 'utf8')).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Twilio error codes that mean the parent's number cannot get WhatsApp messages
const NUMBER_ERRORS = new Set([63003, 63024, 21211, 21614]);

module.exports = { enabled, sendWhatsApp, validSignature, waAddress, NUMBER_ERRORS, state };
