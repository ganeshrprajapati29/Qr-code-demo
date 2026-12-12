const config = require('../../config');
const Message = require('../../models/Message');
const Student = require('../../models/Student');
const { raise } = require('../alerts');
const Setting = require('../../models/Setting');
const texts = require('../texts');

const providers = { demo: require('./demo'), whatsapp: require('./whatsapp') };
const provider = () => providers[config.messages.provider] || providers.demo;
const telegram = require('../telegram');
const twilio = require('./twilio');
const sms = require('../sms');
const apitxtwa = require('./apitxtwa');
const { isDemoNumber } = require('../../utils/demoNumber');

// template names: Settings (admin can change them) over the installer's starting values
function waTemplates(s) {
  const out = {};
  for (const k of ['arrivalPhoto', 'arrival', 'status', 'pickupDone']) {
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
  if (twilio.enabled()) return 'twilio'; // WhatsApp via Twilio (text + photo)
  if (telegram.enabled() && student?.telegramChats?.length) return 'telegram';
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
async function notify({ student, kind, data, pickup = null, to, photoPath, photo }) {
  const s = await Setting.get();
  const lang = student?.guardianLang === 'en' ? 'en' : 'hi';
  const { text, vars } = texts[kind]({ school: s.schoolName, ...data }, lang);
  const wa = apitxtwa.enabled() && config.messages.provider !== 'demo'
    ? apitxtwa.build(kind, { student, data, school: s.schoolName, lang, tpl: waTemplates(s), photoUrl: kind === 'arrival' && student?.photo ? signedPhotoUrl('students', student.photo) : null })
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
      // test mode: only the test number gets WhatsApp (no messages to the demo's fake parents)
      if (isDemoNumber(msg.to)) {
        msg.status = 'skipped';
        msg.error = 'Demo number (made-up), WhatsApp not sent — put the real parent number';
        await msg.save();
        return;
      }
      const test = config.apitxtWa.testTo;
      if (test && !test.split(',').includes(String(msg.to).slice(-10))) {
        msg.status = 'skipped';
        msg.error = `WhatsApp test mode: only ${test} receive messages`;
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
        if (e.numberProblem) return void (await updateStatus(msg, 'failed', { error: e.message, numberProblem: true }));
        // template not approved yet / no balance / network: Telegram if the parent joined, else the office queue
        msg.error = String(e.message).slice(0, 200);
        if (telegram.enabled() && student?.telegramChats?.length) {
          try {
            await telegram.sendToParents(student, msg, { photoPath });
            msg.provider = 'telegram';
            msg.channels = ['apitxt-failed', 'telegram'];
            await msg.save();
            return void (await updateStatus(msg, 'delivered'));
          } catch { /* fall through to the office */ }
        }
        msg.provider = 'manual';
        msg.channels = ['apitxt-failed', 'manual'];
        msg.status = 'pending';
        await msg.save();
      }
      return;
    }
    if (way === 'twilio') {
      // test mode: only the child whose parent number IS the test number gets messages (no spam to the tester)
      const test = config.twilio.testTo;
      if (test && test.replace(/\D/g, '').slice(-10) !== msg.to) {
        msg.status = 'skipped';
        msg.error = `Twilio test mode: only ${test.replace('whatsapp:', '')} receives messages`;
        await msg.save();
        return;
      }
      // arrival / exit: the child's photo; pickup: the photo of the person who came (one image per WhatsApp message)
      const mediaUrl = photo ? signedPhotoUrl(photo.kind, photo.name) : ['arrival', 'exit'].includes(kind) && student?.photo ? signedPhotoUrl('students', student.photo) : null;
      const cb = config.publicUrl.startsWith('https://') ? `${config.publicUrl}/api/webhooks/twilio` : undefined;
      try {
        const r = await twilio.sendWhatsApp({ to: twilio.waAddress(msg.to), body: msg.text, mediaUrl, statusCallback: cb });
        msg.providerId = r.sid;
        msg.sentTo = r.to;
        msg.mediaUrl = mediaUrl ? mediaUrl.split('?')[0] : '';
        await updateStatus(msg, 'sent');
      } catch (e) {
        if (e.numberProblem) return void (await updateStatus(msg, 'failed', { error: e.message, numberProblem: true }));
        // Twilio down / not allowed: hand it to the office WhatsApp queue so it is never lost
        twilio.state.lastError = String(e.message).slice(0, 200);
        msg.provider = 'manual';
        msg.channels = ['twilio-failed', 'manual'];
        msg.status = 'pending';
        msg.error = String(e.message).slice(0, 200);
        await msg.save();
      }
      return;
    }
    if (way === 'telegram') {
      try {
        await telegram.sendToParents(student, msg, { photoPath });
        await updateStatus(msg, 'delivered'); // Telegram accepted it for the parent's chat
      } catch (e) {
        // Telegram failed (bot blocked, network): never lose the message, hand it to the office queue
        msg.provider = 'manual';
        msg.channels = ['telegram-failed', 'manual'];
        msg.status = 'pending';
        msg.error = `Telegram: ${String(e.message).slice(0, 200)}`;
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
  job.finally(() => notify.pending.delete(job));
  return msg;
}
notify.pending = new Set();
notify.flush = () => Promise.all([...notify.pending]);

function shapeMessage(m) {
  if (!m) return null;
  return { id: String(m._id), kind: m.kind, status: m.status, via: m.provider, error: m.error, sentAt: m.sentAt, deliveredAt: m.deliveredAt, readAt: m.readAt, createdAt: m.createdAt };
}

module.exports = { notify, updateStatus, shapeMessage, provider, route, waLink, waTemplates };
