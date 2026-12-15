const config = require('../../config');
const Message = require('../../models/Message');
const Student = require('../../models/Student');
const { raise } = require('../alerts');
const Setting = require('../../models/Setting');
const texts = require('../texts');

const providers = { demo: require('./demo'), whatsapp: require('./whatsapp') };
const provider = () => providers[config.messages.provider] || providers.demo;
const sms = require('../sms');
const apitxtwa = require('./apitxtwa');
const { isDemoNumber } = require('../../utils/demoNumber');

// template names: Settings (admin can change them) over the installer's starting values
function waTemplates(s) {
  const out = {};
  for (const k of ['arrivalPhoto', 'arrival', 'status', 'pickupDone', 'otp']) {
    const t = s.waTemplates?.[k];
    const [name = '', lang = ''] = String(config.apitxtWa.templates[k] || '').split(':').map((x) => x.trim());
    out[k] = t?.name ? { name: t.name, lang: t.lang || '' } : { name, lang };
  }
  return out;
}
const { signedPhotoUrl } = require('../mediaLink');
const waApiReady = () => Boolean(config.whatsapp.token && config.whatsapp.phoneNumberId);

const RANK = { queued: 0, pending: 0, skipped: 0, sent: 1, delivered: 2, read: 3 };

// which way a parent message goes
function route(student, waTemplate = null) {
  const mode = config.messages.provider;
  if (mode === 'demo') return 'demo';
  if (waTemplate) return 'apitxt'; // WhatsApp template via apitxt (text + photo)
  if (mode === 'whatsapp' || (mode === 'auto' && waApiReady())) return 'whatsapp';
  return 'manual'; // office sends it by hand on WhatsApp (no API)
}
const waLink = (to, text) => `https://wa.me/91${to}?text=${encodeURIComponent(text)}`;

// status never goes backwards (read -> delivered), failed is terminal
async function updateStatus(msgOrId, status, { error = '', numberProblem = false, at = new Date() } = {}) {
  // note: a mongoose ObjectId also has an `_id` getter, so check for a real document
  const msg = msgOrId instanceof Message ? msgOrId : msgOrId ? await Message.findById(msgOrId) : null;
  if (!msg || msg.status === 'failed') return msg;
  if (status !== 'failed' && RANK[status] <= RANK[msg.status]) return msg;
  msg.status = status;
  if (status === 'sent') msg.sentAt = at;
  if (status === 'delivered') { msg.deliveredAt = at; msg.sentAt ||= at; }
  if (status === 'read') { msg.readAt = at; msg.deliveredAt ||= at; msg.sentAt ||= at; }
  if (status === 'failed') { msg.failedAt = at; msg.error = String(error).slice(0, 300); }
  await msg.save();

  if (msg.student) {
    if (status === 'failed') {
      const student = await Student.findById(msg.student);
      if (student) {
        student.phoneStatus = 'failed';
        student.phoneStatusNote = numberProblem ? 'नंबर गलत या बंद है' : 'मैसेज नहीं पहुँचा';
        await student.save();
        await raise('message_failed', { student: student._id, pickup: msg.pickup, className: student.className }, {
          student: student.name, cls: student.className, phone: student.guardianPhone,
          reasonHi: student.phoneStatusNote, reasonEn: numberProblem ? 'number is wrong or switched off' : 'not delivered',
        });
      }
    } else if (status === 'delivered' || status === 'read') {
      await Student.updateOne({ _id: msg.student, phoneStatus: { $ne: 'ok' } }, { phoneStatus: 'ok', phoneStatusNote: '' });
    }
  }
  return msg;
}

// Creates the message record and sends it in the background (gate screen never waits on the network).
async function notify({ student, kind, data, pickup = null, to, photoUrl = null }) {
  const s = await Setting.get();
  const lang = student?.guardianLang === 'en' ? 'en' : 'hi';
  const { text, vars } = texts[kind]({ school: s.schoolName, ...data }, lang);
  const wa = apitxtwa.enabled() && config.messages.provider !== 'demo'
    ? apitxtwa.build(kind, { student, data, school: s.schoolName, lang, tpl: waTemplates(s), photoUrl: photoUrl || (student?.photo && /\.(jpe?g|png)$/i.test(student.photo) ? signedPhotoUrl('students', student.photo) : null) })
    : null;
  const way = route(student, wa);
  const msg = await Message.create({ to: to || student.guardianPhone, student: student?._id, pickup, kind, text, lang, vars, provider: way, channels: [way], status: way === 'manual' ? 'pending' : 'queued' });
  // extra SMS copy (apitxt sendMsg) when the client's DLT template for this kind is configured
  if (way !== 'demo' && msg.to && sms.dltReady(kind)) {
    const j = sms.sendMsg([msg.to], text, kind)
      .then((r) => { if (!r.skipped) return Message.updateOne({ _id: msg._id }, { $addToSet: { channels: 'sms' } }); })
      .catch(() => {});
    notify.pending.add(j);
    j.finally(() => notify.pending.delete(j));
  }
  if (way === 'manual') return msg; // waits in the office's WhatsApp queue
  const p = way === 'demo' ? providers.demo : providers.whatsapp;
  const job = (async () => {
    if (way === 'apitxt') {
      // test mode (only test numbers) / made-up demo numbers: nothing is sent, no credit used
      const why = blockReason(msg.to);
      if (why) {
        msg.status = 'skipped';
        msg.error = why;
        await msg.save();
        return;
      }
      try {
        // try the chosen template; if it is not found / not approved (203) try the next one (photo -> text)
        let r;
        for (const [i, job] of [wa, ...(wa.fallbacks || [])].entries()) {
          try {
            r = await apitxtwa.send({ to: msg.to, ...job });
            if (i > 0) Object.assign(wa, job); // record what really went
            break;
          } catch (e) {
            if (Number(e.code) !== 203 || i === (wa.fallbacks || []).length) throw e;
          }
        }
        msg.providerId = r.requestId;
        msg.sentTo = `91${String(msg.to).slice(-10)}`;
        msg.mediaUrl = wa.imageUrl ? 'header-image' : ''; // (the signed link itself is not stored)
        msg.channels = [`whatsapp:${wa.name}`];
        await msg.save();
        await updateStatus(msg, 'sent');
      } catch (e) {
        // (pickup: the OTP SMS backup is sent by the pickup route, which waits for this job)
        if (e.numberProblem) return void (await updateStatus(msg, 'failed', { error: e.message, numberProblem: true }));
        // template not approved yet / no balance / network: the office WhatsApp queue (never lost)
        msg.error = String(e.message).slice(0, 200);
        msg.provider = 'manual';
        msg.channels = ['apitxt-failed', 'manual'];
        msg.status = 'pending';
        await msg.save();
      }
      return;
    }
    try {
      const r = await p.send(msg);
      msg.providerId = r.providerId;
      await updateStatus(msg, 'sent');
      if (r.deliverAfterMs !== undefined) {
        setTimeout(() => updateStatus(msg._id, 'delivered').catch(() => {}), r.deliverAfterMs).unref?.();
      }
    } catch (e) {
      await updateStatus(msg, 'failed', { error: e.message, numberProblem: e.numberProblem });
    }
  })();
  notify.pending.add(job);
  notify.jobs.set(msg, job.catch(() => {}));
  job.finally(() => notify.pending.delete(job));
  return msg;
}
notify.pending = new Set();
// msg -> its send job (the pickup route waits for it to know if the OTP reached WhatsApp)
notify.jobs = new WeakMap();

// test mode / made-up demo number: why this number must not get a WhatsApp ('' = it may)
function blockReason(to) {
  if (isDemoNumber(to)) return 'Demo number (made-up), WhatsApp not sent — put the real number';
  const test = config.apitxtWa.testTo;
  if (test && !test.split(',').includes(String(to).slice(-10))) return `WhatsApp test mode: only ${test} receive messages`;
  return '';
}

/**
 * School alerts for the principal / admin on WhatsApp (status template), to the mobile set in Logins.
 * subject = child "Name (Class)" or a short title. Returns how many were sent.
 */
async function notifyStaff({ text, textEn, subject = 'School gate alert', roles = ['admin', 'principal'] }) {
  if (config.messages.provider === 'demo' || !apitxtwa.enabled()) return 0;
  const s = await Setting.get();
  const tpl = waTemplates(s).status;
  if (!tpl.name) return 0;
  const User = require('../../models/User');
  const staff = await User.find({ role: { $in: roles }, active: true, mobile: { $nin: ['', null] } }).select('name mobile');
  const now = new Date();
  let n = 0;
  const seen = new Set();
  for (const u of staff) {
    if (seen.has(u.mobile)) continue; // one message per phone
    seen.add(u.mobile);
    const msg = await Message.create({ to: u.mobile, kind: 'staff_alert', text: `⚠ ${text}`, lang: 'hi', provider: 'apitxt', channels: [`whatsapp:${tpl.name}`], status: 'queued' });
    const why = blockReason(u.mobile);
    if (why) { msg.status = 'skipped'; msg.error = why; await msg.save(); continue; }
    const status = textEn && textEn !== text ? `${textEn} | ${text}` : text;
    try {
      const r = await apitxtwa.send({ to: u.mobile, name: tpl.name, lang: tpl.lang, params: [u.name, subject, `ALERT: ${status}`, apitxtwa.dateFmt.format(now), apitxtwa.timeFmt.format(now), s.schoolName] });
      msg.providerId = r.requestId;
      msg.sentTo = `91${u.mobile}`;
      await msg.save();
      await updateStatus(msg, 'sent');
      n++;
    } catch (e) {
      msg.status = 'failed';
      msg.error = String(e.message).slice(0, 200);
      msg.failedAt = new Date();
      await msg.save();
    }
  }
  return n;
}
notify.flush = () => Promise.all([...notify.pending]);

function shapeMessage(m) {
  if (!m) return null;
  return { id: String(m._id), kind: m.kind, status: m.status, via: m.provider, error: m.error, sentAt: m.sentAt, deliveredAt: m.deliveredAt, readAt: m.readAt, createdAt: m.createdAt };
}

module.exports = { notify, notifyStaff, blockReason, updateStatus, shapeMessage, provider, route, waLink, waTemplates };
