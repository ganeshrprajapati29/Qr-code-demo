const express = require('express');
const mongoose = require('mongoose');
const Student = require('../models/Student');
const HttpError = require('../utils/httpError');
const { str, className } = require('../utils/validate');
const { normalizePhone, isValidPhone } = require('../utils/phone');
const { requireRole } = require('../middleware/auth');
const { saveImage, removeImage, sendImage } = require('../services/photos');
const { newCardToken, newCardNo, newLinkCode, qrContent, reissueCard, blockCard } = require('../services/cards');
const { parseCsv, mapHeader } = require('../services/csv');
const { audit } = require('../services/audit');
const { raise } = require('../services/alerts');

const router = express.Router();
const managers = requireRole('admin', 'principal');

function shape(s, { withCard = false } = {}) {
  const o = {
    id: String(s._id),
    name: s.name,
    className: s.className,
    rollNo: s.rollNo,
    guardianName: s.guardianName,
    guardianPhone: s.guardianPhone,
    guardianLang: s.guardianLang || 'hi',
    photoUrl: s.photo ? `/api/students/${s._id}/photo?v=${encodeURIComponent(s.photo)}` : null,
    cardVersion: s.cardVersion,
    cardNo: s.cardNo,
    cardIssuedAt: s.cardIssuedAt,
    cardBlocked: s.cardBlocked,
    cardBlockedAt: s.cardBlockedAt,
    cardBlockedBy: s.cardBlockedBy,
    telegramLinked: (s.telegramChats || []).length,
    phoneStatus: s.phoneStatus,
    phoneStatusNote: s.phoneStatusNote,
    phoneVerifiedAt: s.phoneVerifiedAt,
    active: s.active,
  };
  if (withCard && !s.cardBlocked) o.qr = qrContent(s.cardToken); // a blocked card is never printed
  return o;
}

function phone(v) {
  const p = normalizePhone(typeof v === 'string' || typeof v === 'number' ? v : '');
  if (!isValidPhone(p)) throw new HttpError(400, 'माँ-बाप का सही 10 अंकों का मोबाइल नंबर डालें');
  return p;
}

const lang = (v) => (v === undefined || v === null || v === '' ? 'hi' : String(v).trim().toLowerCase().startsWith('en') || String(v).trim().toLowerCase() === 'english' ? 'en' : 'hi');

async function load(id) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'बच्चा नहीं मिला');
  const s = await Student.findById(id);
  if (!s) throw new HttpError(404, 'बच्चा नहीं मिला');
  return s;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// GET /api/students?class=5A&search=&inactive=1
router.get('/', managers, async (req, res) => {
  const filter = { active: req.query.inactive === '1' ? false : true };
  if (typeof req.query.class === 'string' && req.query.class) filter.className = req.query.class.toUpperCase();
  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    const q = escapeRegex(req.query.search.trim().slice(0, 40));
    filter.$or = [{ name: { $regex: q, $options: 'i' } }, { guardianPhone: { $regex: q } }, { rollNo: { $regex: q, $options: 'i' } }];
  }
  const list = await Student.find(filter).sort({ className: 1, rollNo: 1, name: 1 }).collation({ locale: 'en', numericOrdering: true });
  res.json({ students: list.map((s) => shape(s)) });
});

// GET /api/students/classes -> [{ className, count }]
router.get('/classes', requireRole('admin', 'principal', 'teacher'), async (req, res) => {
  const rows = await Student.aggregate([{ $match: { active: true } }, { $group: { _id: '$className', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]);
  let classes = rows.map((r) => ({ className: r._id, count: r.count }));
  if (req.user.role === 'teacher') classes = classes.filter((c) => req.user.classes.includes(c.className));
  res.json({ classes });
});

// GET /api/students/cards?class=5A  (or ?ids=a,b) -> data for printable cards
router.get('/cards', managers, async (req, res) => {
  const filter = { active: true };
  if (typeof req.query.class === 'string' && req.query.class) filter.className = req.query.class.toUpperCase();
  if (typeof req.query.ids === 'string' && req.query.ids) {
    const ids = req.query.ids.split(',').filter((x) => mongoose.isValidObjectId(x));
    filter._id = { $in: ids };
  }
  const list = await Student.find(filter).sort({ className: 1, rollNo: 1, name: 1 }).collation({ locale: 'en', numericOrdering: true });
  const working = list.filter((s) => !s.cardBlocked);
  res.json({ students: working.map((s) => shape(s, { withCard: true })), blocked: list.length - working.length });
});

// ---- parent's number check: OTP by SMS, the parent tells it to the office ----
const PHONE_OTP = { hash: 'phoneOtpHash', exp: 'phoneOtpExp', tries: 'phoneOtpTries' };
router.post('/:id/verify-phone/send', managers, async (req, res) => {
  const s = await load(req.params.id);
  const r = await require('../services/otp').issue(s, PHONE_OTP, s.guardianPhone, 4);
  res.json({ ok: true, to: s.guardianPhone, ttlMin: r.ttlMin });
});
router.post('/:id/verify-phone', managers, async (req, res) => {
  const s = await load(req.params.id);
  await require('../services/otp').check(s, PHONE_OTP, req.body?.otp);
  s.phoneVerifiedAt = new Date();
  s.phoneStatus = 'ok';
  s.phoneStatusNote = '';
  await s.save();
  await audit(req, 'student.phone.verified', `${s.name} ${s.guardianPhone}`);
  res.json({ student: shape(s, { withCard: true }) });
});

// ---- Telegram: invite links for parents ----
const telegram = require('../services/telegram');
function inviteText(s, link, school) {
  return s.guardianLang === 'en'
    ? `${school}: Get free messages about ${s.name} (Class ${s.className}) on Telegram — arrival, leaving, absence and safe pickup. Open this link and tap START: ${link}`
    : `${school}: ${s.name} (क्लास ${s.className}) के आने, जाने, न आने और सुरक्षित पिकअप के मैसेज Telegram पर मुफ्त पाएँ। यह लिंक खोलकर START दबाएँ: ${link}`;
}

// GET /api/students/telegram-invites?class=5A -> invite links (send them once on WhatsApp)
router.get('/telegram-invites', managers, async (req, res) => {
  const filter = { active: true };
  if (typeof req.query.class === 'string' && req.query.class) filter.className = req.query.class.toUpperCase();
  const list = await Student.find(filter).sort({ className: 1, rollNo: 1, name: 1 }).collation({ locale: 'en', numericOrdering: true });
  const school = (await require('../models/Setting').get()).schoolName;
  const { waLink } = require('../services/notify');
  const out = [];
  for (const s of list) {
    const link = await telegram.deepLink(`p_${s.tgLinkCode}`);
    out.push({ id: String(s._id), name: s.name, className: s.className, guardianPhone: s.guardianPhone, linked: s.telegramChats.length, link, waUrl: link ? waLink(s.guardianPhone, inviteText(s, link, school)) : null });
  }
  res.json({ botReady: telegram.enabled(), bot: await telegram.username(), students: out });
});

router.get('/:id/telegram', managers, async (req, res) => {
  const s = await load(req.params.id);
  const link = await telegram.deepLink(`p_${s.tgLinkCode}`);
  const school = (await require('../models/Setting').get()).schoolName;
  const { waLink } = require('../services/notify');
  res.json({
    botReady: telegram.enabled(),
    link,
    waUrl: link ? waLink(s.guardianPhone, inviteText(s, link, school)) : null,
    chats: s.telegramChats.map((c) => ({ name: c.name, linkedAt: c.linkedAt })),
  });
});

// new link + disconnect everyone (e.g. phone lost)
router.post('/:id/telegram/reset', managers, async (req, res) => {
  const s = await load(req.params.id);
  s.tgLinkCode = newLinkCode();
  s.telegramChats = [];
  await s.save();
  await audit(req, 'telegram.reset', s.name);
  res.json({ ok: true, link: await telegram.deepLink(`p_${s.tgLinkCode}`) });
});

router.get('/:id', managers, async (req, res) => {
  res.json({ student: shape(await load(req.params.id), { withCard: true }) });
});

// photo for staff screens (guard sees it at the gate)
router.get('/:id/photo', requireRole('admin', 'principal', 'teacher', 'guard'), async (req, res) => {
  const s = await load(req.params.id);
  if (!s.photo) throw new HttpError(404, 'फोटो नहीं है');
  await sendImage(res, 'students', s.photo);
});

router.post('/', managers, async (req, res) => {
  const b = req.body || {};
  const data = {
    name: str(b.name, 'बच्चे का नाम', { min: 2, max: 80 }),
    className: className(b.className),
    rollNo: str(b.rollNo, 'रोल नंबर', { max: 12, optional: true }),
    guardianName: str(b.guardianName, 'अभिभावक का नाम', { max: 60, optional: true }),
    guardianPhone: phone(b.guardianPhone),
    guardianLang: lang(b.guardianLang),
    cardToken: newCardToken(),
    cardNo: newCardNo(),
    tgLinkCode: newLinkCode(),
  };
  if (b.photo) data.photo = await saveImage('students', b.photo);
  const s = await Student.create(data);
  await audit(req, 'student.add', `${s.name} (${s.className})`);
  res.status(201).json({ student: shape(s, { withCard: true }) });
});

router.patch('/:id', managers, async (req, res) => {
  const s = await load(req.params.id);
  const b = req.body || {};
  if (b.name !== undefined) s.name = str(b.name, 'बच्चे का नाम', { min: 2, max: 80 });
  if (b.className !== undefined) s.className = className(b.className);
  if (b.rollNo !== undefined) s.rollNo = str(b.rollNo, 'रोल नंबर', { max: 12, optional: true });
  if (b.guardianName !== undefined) s.guardianName = str(b.guardianName, 'अभिभावक का नाम', { max: 60, optional: true });
  if (b.guardianPhone !== undefined) {
    const p = phone(b.guardianPhone);
    if (p !== s.guardianPhone) {
      s.guardianPhone = p;
      s.phoneStatus = 'unknown';
      s.phoneStatusNote = '';
      s.phoneVerifiedAt = null; // a new number must be checked again
    }
  }
  if (b.guardianLang !== undefined) s.guardianLang = lang(b.guardianLang);
  if (b.photo) {
    const old = s.photo;
    s.photo = await saveImage('students', b.photo);
    if (old) await removeImage('students', old);
  }
  await s.save();
  await audit(req, 'student.edit', `${s.name} (${s.className})`);
  res.json({ student: shape(s, { withCard: true }) });
});

// remove = archive (history stays in reports), card stops working
router.delete('/:id', managers, async (req, res) => {
  const s = await load(req.params.id);
  if (!s.active) return res.json({ ok: true });
  s.active = false;
  s.removedAt = new Date();
  await blockCard(s, req.user.name); // the printed card stops working
  await audit(req, 'student.remove', `${s.name} (${s.className})`);
  res.json({ ok: true });
});

router.post('/:id/restore', managers, async (req, res) => {
  const s = await load(req.params.id);
  s.active = true;
  s.removedAt = null;
  await s.save();
  await audit(req, 'student.restore', s.name);
  res.json({ student: shape(s, { withCard: true }) });
});

// "कार्ड बंद करें": one tap, the printed card stops working at once
router.post('/:id/block-card', managers, async (req, res) => {
  const s = await load(req.params.id);
  if (s.cardBlocked) throw new HttpError(409, 'यह कार्ड पहले से बंद है');
  await blockCard(s, req.user.name);
  await audit(req, 'card.block', `${s.name} (${s.className}) ${s.cardNo}`);
  await raise('card_blocked', { student: s._id, className: s.className }, { student: s.name, cls: s.className, cardNo: s.cardNo, by: req.user.name }, 'card_blocked', { notifyStaff: true });
  res.json({ student: shape(s, { withCard: true }) });
});

// new card with a new QR and a new card ID; the old card stops working
router.post('/:id/new-card', managers, async (req, res) => {
  const s = await load(req.params.id);
  if (!s.active) throw new HttpError(400, 'हटाए गए बच्चे का कार्ड नहीं बन सकता');
  await reissueCard(s);
  await audit(req, 'card.reissue', `${s.name} (${s.className}) ${s.cardNo}`);
  res.json({ student: shape(s, { withCard: true }) });
});

// POST /api/students/import { csv, dryRun }
router.post('/import', managers, async (req, res) => {
  const { csv, dryRun } = req.body || {};
  if (typeof csv !== 'string' || !csv.trim()) throw new HttpError(400, 'CSV फ़ाइल खाली है');
  if (csv.length > 500000) throw new HttpError(400, 'फ़ाइल बहुत बड़ी है');
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new HttpError(400, 'CSV में हेडर और कम से कम एक बच्चा होना चाहिए');
  const idx = mapHeader(rows[0]);
  for (const f of ['name', 'className', 'guardianPhone']) {
    if (idx[f] === undefined) throw new HttpError(400, 'CSV के पहले लाइन में ये कॉलम होने चाहिए: name, class, mobile');
  }
  const ok = [];
  const errors = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    try {
      ok.push({
        name: str(r[idx.name], 'नाम', { min: 2, max: 80 }),
        className: className(r[idx.className]),
        guardianPhone: phone(r[idx.guardianPhone]),
        guardianName: idx.guardianName !== undefined ? str(r[idx.guardianName], 'अभिभावक', { max: 60, optional: true }) : '',
        rollNo: idx.rollNo !== undefined ? str(r[idx.rollNo], 'रोल', { max: 12, optional: true }) : '',
        guardianLang: idx.guardianLang !== undefined ? lang(r[idx.guardianLang]) : 'hi',
      });
    } catch (e) {
      errors.push({ line, error: e.message });
    }
  });
  if (ok.length > 2000) throw new HttpError(400, 'एक बार में 2000 बच्चों तक जोड़ें');
  if (dryRun || errors.length) return res.json({ dryRun: true, valid: ok.length, errors, preview: ok.slice(0, 5) });
  const docs = await Student.insertMany(ok.map((d) => ({ ...d, cardToken: newCardToken(), cardNo: newCardNo(), tgLinkCode: newLinkCode() })));
  await audit(req, 'student.import', `${docs.length} बच्चे`);
  res.status(201).json({ imported: docs.length, errors: [] });
});

module.exports = router;
