// WhatsApp through apitxt.com (Meta Cloud API, approved templates only)
//   POST https://apitxt.com/api/sendWA  (JSON)
//   { authkey, project_ref_id, template_name, mobiles: "91XXXXXXXXXX", language?, body_params: [..], header_image_url? }
//   ok    -> {"status":200,"message":"success","request_id":"WA_…",…}
//   error -> {"status":203,"message":"Template not found or not approved."}  (HTTP 200!)
//            {"status":"AUTH_FAILED",…} (401), {"status":"error","errors":[…]} (400)
//
// Templates the school registered (body variables in this order):
//   arrivalPhoto  IMAGE header + "Hello {{1}}, Your child {{2}} has arrived at school. Arrival Time: {{3}} School: {{4}} …"
//   arrival       "Hello {{1}}, Your child {{2}} has successfully arrived at school today at {{3}}. School: {{4}} …"
//   status        "Hello {{1}}, School status update for your child {{2}}. Status: {{3}} Date: {{4}} Time: {{5}} School: {{6}} …"
//   pickupDone    "Hello {{1}}, Pickup verification successful. Student: {{2}} Pickup authorized person: {{3}} Date: {{4}} Time: {{5}} School: {{6}} …"
const config = require('../../config');

const state = { lastError: '', lastOkAt: null, sent: 0 };
const enabled = () => Boolean(config.sms.key && config.apitxtWa.project);

class WaError extends Error {}

// Meta refuses variables with new lines, tabs or 4+ spaces in a row, and empty variables
const clean = (v) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 900) || '-';

const dateFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });

const STATUS = {
  exit: () => 'Left school with parent / माता-पिता के साथ स्कूल से निकले',
  absent: (d) => `Not reached school by ${d.time} today. Please inform the school if on leave / आज ${d.time} तक स्कूल नहीं पहुँचे`,
  pickup_request: (d) => `PICKUP REQUEST: ${d.picker}${d.relation ? ` (${d.relation})` : ''} is at the gate to take your child. See photo and tap YES or NO: ${d.link} | OTP ${d.otp} - tell it only if you agree (valid ${d.ttl} min)`,
  alert: (d, lang) => (lang === 'en' ? d.textEn || d.text : d.text),
};

/**
 * Which template + variables for one parent message. null = no template set for this kind.
 * tpl = Setting.waTemplates ; photoUrl = public https link to the child's photo (or null)
 */
function build(kind, { student, data, school, lang, tpl, photoUrl, at = new Date() }) {
  const parent = student?.guardianName || (lang === 'en' ? 'Parent' : 'Parent / अभिभावक');
  const child = student ? `${student.name} (Class ${student.className})` : data.name;
  const pick = (key) => (tpl?.[key]?.name ? { name: tpl[key].name.trim(), lang: (tpl[key].lang || '').trim() } : null);
  if (kind === 'arrival') {
    // in order of preference; later ones are used if an earlier template is not found / not approved
    const list = [];
    if (photoUrl && pick('arrivalPhoto')) list.push({ ...pick('arrivalPhoto'), params: [parent, child, data.time, school], imageUrl: photoUrl });
    if (pick('arrival')) list.push({ ...pick('arrival'), params: [parent, child, data.time, school], imageUrl: photoUrl || null });
    if (pick('status')) list.push({ ...pick('status'), params: [parent, child, 'Arrived at school / स्कूल पहुँच गए', dateFmt.format(at), data.time, school], imageUrl: photoUrl || null });
    return list.length ? { ...list[0], fallbacks: list.slice(1) } : null;
  }
  if (kind === 'pickup_done') {
    const t = pick('pickupDone');
    if (t) return { ...t, params: [parent, child, data.picker, dateFmt.format(at), data.time, school], imageUrl: photoUrl || null };
  }
  const t = pick('status');
  if (!t) return null;
  const status = kind === 'pickup_done' ? `Handed over to ${data.picker} after OTP check` : STATUS[kind]?.(data, lang);
  if (!status) return null;
  return { ...t, params: [parent, child, status, dateFmt.format(at), data.time || timeFmt.format(at), school], imageUrl: photoUrl || null };
}

// public HTTPS link of the default header image (templates with an IMAGE header refuse a send without one)
const defaultImage = () => (config.publicUrl.startsWith('https://') ? `${config.publicUrl}/api/public/wa-header.png` : null);

/**
 * Every template message carries a header image: the child's photo, else the school's default image.
 * Templates without an IMAGE header ignore it; templates with one fail without it ("image.link is not a valid URI").
 * If the given photo link is refused, the same message is sent again with the default image.
 */
async function send(opts) {
  const isOtp = Boolean(opts.urlButtons?.length);
  const fallback = isOtp ? null : defaultImage();
  const first = { ...opts, imageUrl: opts.imageUrl || fallback };
  try {
    return await sendOnce(first);
  } catch (e) {
    if (fallback && first.imageUrl !== fallback && /image|media|header/i.test(e.message) && !e.numberProblem) return sendOnce({ ...opts, imageUrl: fallback });
    throw e;
  }
}

async function sendOnce({ to, name, lang, params, imageUrl, urlButtons }) {
  if (!enabled()) throw new WaError('apitxt WhatsApp not set up (APITXT_AUTHKEY, APITXT_WA_PROJECT)');
  const mobile = String(to).replace(/\D/g, '').slice(-10);
  if (!/^[6-9]\d{9}$/.test(mobile)) throw Object.assign(new WaError('WhatsApp: invalid mobile'), { numberProblem: true });
  const body = { authkey: config.sms.key, project_ref_id: config.apitxtWa.project, template_name: name, mobiles: `91${mobile}`, body_params: params.map(clean) };
  if (lang) body.language = lang;
  if (imageUrl) body.header_image_url = imageUrl;
  // AUTHENTICATION templates: the copy-code button carries the OTP as its URL value
  if (urlButtons?.length) body.url_buttons = urlButtons.map(clean);
  let res;
  try {
    res = await fetch(`${config.sms.base}/api/sendWA`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw Object.assign(new WaError(`WhatsApp: ${e.cause?.code || e.message}`), { network: true });
  }
  const d = await res.json().catch(() => ({}));
  const code = d.status;
  // per-number result from Meta, e.g. {"status":400,"message":"failed","details":[{"status":"Failed","error":"100: (#100) Invalid parameter"}]}
  const detail = Array.isArray(d.details) ? d.details[0] : null;
  const ok = (code === 200 || code === '200' || code === 'success' || d.message === 'success') && !(detail && detail.status && !/sent|success|accepted|queued/i.test(detail.status));
  if (ok) {
    state.lastError = '';
    state.lastOkAt = new Date();
    state.sent += 1;
    return { requestId: detail?.message_id || d.request_id || null };
  }
  if (Number(code) === 311) return { requestId: null, duplicate: true }; // same message < 15 s ago: already sent
  const msg = detail?.error || d.errors?.map((x) => x.message).join(', ') || d.message || `HTTP ${res.status}`;
  const e = new WaError(`WhatsApp (${code ?? res.status}): ${msg}`);
  e.code = code;
  // 202 no valid number; Meta 131026 = number not on WhatsApp / cannot receive
  e.numberProblem = Number(code) === 202 || /\b131026\b|not a valid whatsapp|not on whatsapp/i.test(msg);
  state.lastError = `${name}: ${e.message}`.slice(0, 250);
  throw e;
}

// Is this template usable? Sends to an invalid number on purpose, so nothing is delivered:
// 202 "No valid mobile numbers" = template found & approved; 203 = name/language wrong or not approved.
async function check(name, lang) {
  const body = { authkey: config.sms.key, project_ref_id: config.apitxtWa.project, template_name: name, mobiles: '12', body_params: ['a', 'b', 'c', 'd'] };
  if (lang) body.language = lang;
  try {
    const r = await fetch(`${config.sms.base}/api/sendWA`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const d = await r.json().catch(() => ({}));
    if (Number(d.status) === 202) return { ok: true };
    if (Number(d.status) === 203) return { ok: false, reason: 'not_found', message: d.message };
    return { ok: false, reason: 'api', message: `${d.status ?? r.status}: ${d.message || ''}` };
  } catch (e) {
    return { ok: false, reason: 'network', message: e.cause?.code || e.message };
  }
}

module.exports = { enabled, build, send, check, clean, state, WaError, dateFmt, timeFmt, defaultImage };
