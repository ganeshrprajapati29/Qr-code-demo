const express = require('express');
const Setting = require('../models/Setting');
const Student = require('../models/Student');
const Message = require('../models/Message');
const Audit = require('../models/Audit');
const HttpError = require('../utils/httpError');
const config = require('../config');
const { requireRole } = require('../middleware/auth');
const { str, className, int } = require('../utils/validate');
const { normalizePhone, isValidPhone } = require('../utils/phone');
const { audit } = require('../services/audit');
const backup = require('../services/backup');
const { reissueCard } = require('../services/cards');
const { updateStatus } = require('../services/notify');

const router = express.Router();
const admin = requireRole('admin');

const shapeSettings = (s) => ({
  schoolName: s.schoolName,
  officePhone: s.officePhone,
  otpTtlMin: s.otpTtlMin,
  parentTimeoutMin: s.parentTimeoutMin,
  pickupPhotoRetentionDays: s.pickupPhotoRetentionDays,
  backupHour: s.backupHour,
  sessionName: s.sessionName,
  dismissalTime: s.dismissalTime,
  repeatGraceMin: s.repeatGraceMin,
  absentAlertTime: s.absentAlertTime,
  absentAlertEnabled: s.absentAlertEnabled,
  leftInsideAfterMin: s.leftInsideAfterMin,
  leftInsideEnabled: s.leftInsideEnabled,
  weeklyOff: s.weeklyOff,
  telegram: require('../services/telegram').status(),
  sms: require('../services/sms').status(),
  waApitxt: {
    enabled: require('../services/notify/apitxtwa').enabled(),
    project: config.apitxtWa.project,
    testTo: config.apitxtWa.testTo,
    photos: config.publicUrl.startsWith('https://'),
    templates: require('../services/notify').waTemplates(s),
    lastError: require('../services/notify/apitxtwa').state.lastError,
    lastOkAt: require('../services/notify/apitxtwa').state.lastOkAt,
    sent: require('../services/notify/apitxtwa').state.sent,
  },
  twilio: {
    enabled: require('../services/notify/twilio').enabled(),
    from: config.twilio.from,
    testTo: config.twilio.testTo,
    photos: config.publicUrl.startsWith('https://'),
    lastError: require('../services/notify/twilio').state.lastError,
  },
  lastBackupAt: s.lastBackupAt,
  messageProvider: config.messages.provider,
});

router.get('/settings', requireRole('admin', 'principal'), async (req, res) => {
  res.json({ settings: shapeSettings(await Setting.get()) });
});

router.put('/settings', admin, async (req, res) => {
  const s = await Setting.get();
  const b = req.body || {};
  if (b.schoolName !== undefined) s.schoolName = str(b.schoolName, 'स्कूल का नाम', { min: 2, max: 80 });
  if (b.officePhone !== undefined) {
    const p = normalizePhone(b.officePhone);
    if (b.officePhone && !/^\d{10,12}$/.test(p)) throw new HttpError(400, 'ऑफिस का फोन नंबर सही नहीं');
    s.officePhone = b.officePhone ? p : '';
  }
  if (b.otpTtlMin !== undefined) s.otpTtlMin = int(b.otpTtlMin, 'OTP समय', { min: 5, max: 10 });
  if (b.parentTimeoutMin !== undefined) s.parentTimeoutMin = int(b.parentTimeoutMin, 'जवाब का समय', { min: 2, max: 10 });
  if (b.pickupPhotoRetentionDays !== undefined) s.pickupPhotoRetentionDays = int(b.pickupPhotoRetentionDays, 'फोटो रखने के दिन', { min: 1, max: 365 });
  if (b.backupHour !== undefined) s.backupHour = int(b.backupHour, 'बैकअप का समय', { min: 0, max: 23 });
  if (b.dismissalTime !== undefined) {
    if (typeof b.dismissalTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.dismissalTime)) throw new HttpError(400, 'छुट्टी का समय HH:MM में लिखें (जैसे 12:30)');
    s.dismissalTime = b.dismissalTime;
  }
  if (b.repeatGraceMin !== undefined) s.repeatGraceMin = int(b.repeatGraceMin, 'दोबारा स्कैन की छूट', { min: 0, max: 30 });
  if (b.absentAlertTime !== undefined) {
    if (typeof b.absentAlertTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.absentAlertTime)) throw new HttpError(400, '“बच्चा नहीं आया” का समय HH:MM में लिखें (जैसे 09:00)');
    s.absentAlertTime = b.absentAlertTime;
  }
  if (b.absentAlertEnabled !== undefined) s.absentAlertEnabled = Boolean(b.absentAlertEnabled);
  if (b.leftInsideAfterMin !== undefined) s.leftInsideAfterMin = int(b.leftInsideAfterMin, 'अंदर रह गया अलर्ट के मिनट', { min: 5, max: 240 });
  if (b.leftInsideEnabled !== undefined) s.leftInsideEnabled = Boolean(b.leftInsideEnabled);
  if (b.weeklyOff !== undefined) {
    if (!Array.isArray(b.weeklyOff) || b.weeklyOff.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new HttpError(400, 'साप्ताहिक छुट्टी के दिन सही नहीं');
    s.weeklyOff = [...new Set(b.weeklyOff)].sort();
  }
  if (b.waTemplates !== undefined) {
    if (!b.waTemplates || typeof b.waTemplates !== 'object') throw new HttpError(400, 'WhatsApp टेम्पलेट सही नहीं');
    for (const k of ['arrivalPhoto', 'arrival', 'status', 'pickupDone']) {
      const t = b.waTemplates[k];
      if (t === undefined) continue;
      const name = typeof t?.name === 'string' ? t.name.trim() : '';
      const lang = typeof t?.lang === 'string' ? t.lang.trim() : '';
      if (name && !/^[a-z0-9_]{1,512}$/.test(name)) throw new HttpError(400, 'टेम्पलेट का नाम सिर्फ छोटे अक्षर a-z, 0-9 और _ में हो (जैसा apitxt में है)');
      if (lang && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(lang)) throw new HttpError(400, 'भाषा कोड जैसे en, en_US, hi लिखें');
      s.waTemplates[k] = { name, lang };
    }
  }
  if (s.parentTimeoutMin > s.otpTtlMin) throw new HttpError(400, 'जवाब का समय OTP के समय से ज़्यादा नहीं हो सकता');
  await s.save();
  await audit(req, 'settings.edit', Object.keys(b).join(', '));
  res.json({ settings: shapeSettings(s) });
});

// POST /api/admin/new-session { sessionName, moves: [{from,to}], removeClasses: [] }
router.post('/new-session', admin, async (req, res) => {
  const b = req.body || {};
  const sessionName = str(b.sessionName, 'सत्र का नाम', { min: 4, max: 20 });
  const moves = Array.isArray(b.moves) ? b.moves.map((m) => ({ from: className(m?.from), to: className(m?.to) })) : [];
  const remove = Array.isArray(b.removeClasses) ? [...new Set(b.removeClasses.map(className))] : [];
  if (moves.some((m) => remove.includes(m.from))) throw new HttpError(400, 'एक ही क्लास को बदलना और हटाना दोनों नहीं हो सकता');
  if (new Set(moves.map((m) => m.from)).size !== moves.length) throw new HttpError(400, 'एक क्लास एक बार ही बदलें');
  const pre = await backup.createBackup('before-session');

  let removed = 0;
  for (const cls of remove) {
    const list = await Student.find({ className: cls, active: true });
    for (const s of list) {
      s.active = false;
      s.removedAt = new Date();
      await reissueCard(s);
      removed++;
    }
  }
  // move in two steps so 5A->6A and 6A->7A do not collide
  const tag = `__${Date.now()}_`;
  let moved = 0;
  for (const m of moves) moved += (await Student.updateMany({ className: m.from, active: true }, { className: tag + m.to })).modifiedCount;
  for (const m of moves) await Student.updateMany({ className: tag + m.to }, { className: m.to });

  const s = await Setting.get();
  s.sessionName = sessionName;
  await s.save();
  await audit(req, 'session.new', `${sessionName}: ${moved} बच्चे आगे बढ़े, ${removed} हटे`);
  res.json({ sessionName, moved, removed, backup: pre.name });
});

router.get('/backups', admin, async (req, res) => {
  res.json({ backups: await backup.listBackups() });
});

router.post('/backups', admin, async (req, res) => {
  const r = await backup.createBackup('manual');
  await audit(req, 'backup.create', r.name);
  res.status(201).json(r);
});

router.post('/backups/restore', admin, async (req, res) => {
  const { name, confirm } = req.body || {};
  if (confirm !== 'RESTORE') throw new HttpError(400, 'पुष्टि के लिए RESTORE लिखें');
  if (typeof name !== 'string') throw new HttpError(400, 'बैकअप चुनें');
  let r;
  try {
    r = await backup.restoreBackup(name);
  } catch (e) {
    throw new HttpError(400, 'बैकअप वापस नहीं आ सका: ' + e.message);
  }
  await audit(req, 'backup.restore', name);
  res.json(r);
});

router.get('/audit', admin, async (req, res) => {
  const rows = await Audit.find().sort({ at: -1 }).limit(200).lean();
  res.json({ audit: rows.map((a) => ({ at: a.at, user: a.userName, action: a.action, detail: a.detail })) });
});

// message log
router.get('/messages', requireRole('admin', 'principal'), async (req, res) => {
  const q = {};
  if (typeof req.query.phone === 'string' && /^\d{10}$/.test(req.query.phone)) q.to = req.query.phone;
  if (req.query.failed === '1') q.status = 'failed';
  const rows = await Message.find(q).sort({ createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 100, 300)).populate('student', 'name className');
  res.json({
    provider: config.messages.provider,
    messages: rows.map((m) => ({
      id: String(m._id), to: m.to, kind: m.kind, text: m.text, status: m.status, error: m.error, via: m.provider, sentTo: m.sentTo, withPhoto: Boolean(m.mediaUrl),
      student: m.student ? { id: String(m.student._id), name: m.student.name, className: m.student.className } : null,
      createdAt: m.createdAt, sentAt: m.sentAt, deliveredAt: m.deliveredAt, readAt: m.readAt,
    })),
  });
});

// ---- manual WhatsApp queue (no WhatsApp API): the office opens WhatsApp with the text ready ----
// Only principal/admin: pickup messages carry the OTP, which the guard must never see.
router.get('/messages/manual', requireRole('admin', 'principal'), async (req, res) => {
  const { waLink } = require('../services/notify');
  const rows = await Message.find({ status: 'pending', provider: 'manual' }).sort({ kind: 1, createdAt: 1 }).limit(300).populate('student', 'name className');
  const urgent = { pickup_request: 0, alert: 1, absent: 2, pickup_done: 3, exit: 4, arrival: 5 };
  rows.sort((a, b) => (urgent[a.kind] ?? 9) - (urgent[b.kind] ?? 9) || a.createdAt - b.createdAt);
  res.json({
    messages: rows.map((m) => ({
      id: String(m._id), to: m.to, kind: m.kind, text: m.text, error: m.error, createdAt: m.createdAt, waUrl: waLink(m.to, m.text),
      student: m.student ? { id: String(m.student._id), name: m.student.name, className: m.student.className } : null,
    })),
  });
});

router.post('/messages/:id/manual-sent', requireRole('admin', 'principal'), async (req, res) => {
  if (!/^[a-f0-9]{24}$/.test(String(req.params.id))) throw new HttpError(404, 'नहीं मिला');
  const m = await Message.findOneAndUpdate({ _id: req.params.id, status: 'pending' }, { status: 'sent', sentAt: new Date(), manualBy: req.user.name }, { returnDocument: 'after' });
  if (!m) throw new HttpError(409, 'यह मैसेज पहले ही भेजा जा चुका है');
  res.json({ ok: true });
});

// ---- SMS (apitxt): send a test OTP ----
router.post('/sms/test', requireRole('admin', 'principal'), async (req, res) => {
  const sms = require('../services/sms');
  if (!sms.enabled()) throw new HttpError(400, 'SMS OTP सेवा सेट नहीं है');
  const to = typeof req.body?.to === 'string' ? req.body.to.replace(/\D/g, '').slice(-10) : '';
  if (!/^[6-9]\d{9}$/.test(to)) throw new HttpError(400, 'सही 10 अंकों का मोबाइल नंबर डालें');
  const otp = require('../utils/crypto').randomDigits(4);
  try {
    const r = await sms.sendOtp(to, otp);
    if (r.skipped) throw new HttpError(400, 'टेस्ट मोड: OTP सिर्फ टेस्ट नंबर पर जाता है');
    await audit(req, 'sms.test', `${to} ${r.requestId}`);
    res.json({ ok: true, to, requestId: r.requestId });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, e.message);
  }
});

// ---- apitxt WhatsApp: are the template names right and approved? (nothing is sent) ----
router.get('/wa/check', requireRole('admin', 'principal'), async (req, res) => {
  const wa = require('../services/notify/apitxtwa');
  if (!wa.enabled()) throw new HttpError(400, 'apitxt WhatsApp सेट नहीं है (APITXT_AUTHKEY, APITXT_WA_PROJECT)');
  const tpl = require('../services/notify').waTemplates(await Setting.get());
  const out = {};
  for (const [k, t] of Object.entries(tpl)) out[k] = t.name ? { name: t.name, lang: t.lang, ...(await wa.check(t.name, t.lang)) } : { name: '', ok: false, reason: 'empty' };
  res.json({ templates: out, testTo: config.apitxtWa.testTo, provider: config.messages.provider });
});

// ---- apitxt WhatsApp: send one template with sample values ----
router.post('/wa/test', requireRole('admin', 'principal'), async (req, res) => {
  const wa = require('../services/notify/apitxtwa');
  const { waTemplates } = require('../services/notify');
  const { signedPhotoUrl } = require('../services/mediaLink');
  if (!wa.enabled()) throw new HttpError(400, 'apitxt WhatsApp सेट नहीं है (APITXT_AUTHKEY, APITXT_WA_PROJECT)');
  const which = req.body?.template;
  if (!['arrivalPhoto', 'arrival', 'status', 'pickupDone'].includes(which)) throw new HttpError(400, 'टेम्पलेट चुनें');
  const to = typeof req.body?.to === 'string' ? req.body.to.replace(/\D/g, '').slice(-10) : config.apitxtWa.testTo.split(',')[0];
  if (!/^[6-9]\d{9}$/.test(to || '')) throw new HttpError(400, 'सही 10 अंकों का मोबाइल नंबर डालें');
  const s = await Setting.get();
  const tpl = waTemplates(s);
  if (!tpl[which].name) throw new HttpError(400, 'पहले इस टेम्पलेट का नाम भरें');
  const st = await Student.findOne({ active: true, photo: /\.(jpe?g|png)$/i }) || await Student.findOne({ active: true });
  const fake = st || { name: 'Test Child', className: '5A', guardianName: 'Parent' };
  const { clock } = require('../utils/time');
  const kind = { arrivalPhoto: 'arrival', arrival: 'arrival', status: 'exit', pickupDone: 'pickup_done' }[which];
  const only = { arrivalPhoto: tpl.arrivalPhoto, arrival: tpl.arrival, status: tpl.status, pickupDone: tpl.pickupDone };
  const photoUrl = which === 'arrivalPhoto' ? (st?.photo ? signedPhotoUrl('students', st.photo) : null) : null;
  if (which === 'arrivalPhoto' && !photoUrl) throw new HttpError(400, 'फोटो वाले टेम्पलेट के लिए किसी बच्चे की JPG/PNG फोटो और https लिंक चाहिए');
  const job = wa.build(kind, { student: fake, data: { name: fake.name, time: clock(), picker: 'Rakesh (Uncle)' }, school: s.schoolName, lang: 'en', tpl: { [which]: only[which] }, photoUrl });
  try {
    const r = await wa.send({ to, ...job });
    await audit(req, 'wa.test', `${which} ${to} ${r.requestId || ''}`);
    res.json({ ok: true, to, template: job.name, requestId: r.requestId, withPhoto: Boolean(job.imageUrl) });
  } catch (e) {
    throw new HttpError(502, e.message);
  }
});

// ---- Twilio: send a test WhatsApp (text + a child's photo) ----
router.post('/twilio/test', requireRole('admin', 'principal'), async (req, res) => {
  const twilio = require('../services/notify/twilio');
  const { signedPhotoUrl } = require('../services/mediaLink');
  if (!twilio.enabled()) throw new HttpError(400, 'Twilio सेट नहीं है');
  const id = req.body?.studentId;
  const st = typeof id === 'string' && /^[a-f0-9]{24}$/.test(id) ? await Student.findById(id) : null;
  const s = await Setting.get();
  const to = typeof req.body?.to === 'string' && /^[6-9]\d{9}$/.test(req.body.to) ? twilio.waAddress(req.body.to) : st ? twilio.waAddress(st.guardianPhone) : config.twilio.testTo;
  if (!to) throw new HttpError(400, 'किसे भेजें? TWILIO_TEST_TO सेट करें या नंबर डालें');
  const body = st
    ? `${s.schoolName}: (टेस्ट) ${st.name} (क्लास ${st.className}) का मैसेज — सुरक्षित गेट से WhatsApp ठीक चल रहा है।`
    : `${s.schoolName}: (टेस्ट) सुरक्षित गेट से WhatsApp ठीक चल रहा है।`;
  const mediaUrl = st?.photo ? signedPhotoUrl('students', st.photo) : null;
  try {
    const r = await twilio.sendWhatsApp({ to, body, mediaUrl });
    twilio.state.lastError = '';
    await audit(req, 'twilio.test', `${r.to} ${r.sid}`);
    res.json({ ok: true, sid: r.sid, status: r.status, to: r.to, withPhoto: Boolean(mediaUrl) });
  } catch (e) {
    twilio.state.lastError = String(e.message).slice(0, 200);
    throw new HttpError(502, e.message);
  }
});

// ---- run a daily check now (demo / testing) ----
router.post('/jobs/:job', requireRole('admin', 'principal'), async (req, res) => {
  const daily = require('../services/daily');
  if (req.params.job === 'absent') return res.json(await daily.runAbsent({ force: true }));
  if (req.params.job === 'left-inside') return res.json(await daily.runLeftInside({ force: true }));
  throw new HttpError(404, 'नहीं मिला');
});

// demo provider only: "parent's phone" opened the message
router.post('/messages/:id/demo-read', requireRole('admin', 'principal'), async (req, res) => {
  if (config.messages.provider !== 'demo') throw new HttpError(400, 'सिर्फ डेमो मोड में');
  await updateStatus(String(req.params.id).match(/^[a-f0-9]{24}$/) ? req.params.id : null, 'read');
  res.json({ ok: true });
});

module.exports = router;
