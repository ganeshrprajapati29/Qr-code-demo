const express = require('express');
const mongoose = require('mongoose');
const Holiday = require('../models/Holiday');
const Leave = require('../models/Leave');
const Student = require('../models/Student');
const HttpError = require('../utils/httpError');
const { requireRole, allowedClasses } = require('../middleware/auth');
const { str } = require('../utils/validate');
const { isDayKey, dayKey } = require('../utils/time');
const { audit } = require('../services/audit');

const router = express.Router();
const office = requireRole('admin', 'principal');
const staff = requireRole('admin', 'principal', 'teacher');

function day(v, field) {
  if (!isDayKey(v)) throw new HttpError(400, `${field} सही नहीं है`);
  return v;
}

// ---- holidays (no absent / left-inside alerts) ----
router.get('/holidays', staff, async (req, res) => {
  const from = isDayKey(req.query.from) ? req.query.from : `${dayKey().slice(0, 4)}-01-01`;
  const list = await Holiday.find({ date: { $gte: from } }).sort({ date: 1 }).lean();
  res.json({ holidays: list.map((h) => ({ id: String(h._id), date: h.date, name: h.name })) });
});

router.post('/holidays', office, async (req, res) => {
  const date = day(req.body?.date, 'तारीख');
  const name = str(req.body?.name, 'छुट्टी का नाम', { min: 2, max: 80 });
  const h = await Holiday.findOneAndUpdate({ date }, { name, by: req.user.name }, { upsert: true, returnDocument: 'after' });
  await audit(req, 'holiday.add', `${date} ${name}`);
  res.status(201).json({ holiday: { id: String(h._id), date: h.date, name: h.name } });
});

router.delete('/holidays/:id', office, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'नहीं मिला');
  await Holiday.deleteOne({ _id: req.params.id });
  res.json({ ok: true });
});

// ---- a child's leave (told in advance) ----
async function studentFor(req, id) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'बच्चा नहीं मिला');
  const s = await Student.findById(id).select('name className active');
  if (!s) throw new HttpError(404, 'बच्चा नहीं मिला');
  const allowed = allowedClasses(req.user);
  if (allowed && !allowed.includes(s.className)) throw new HttpError(403, 'यह आपकी क्लास नहीं है', { reason: 'FORBIDDEN' });
  return s;
}
const shapeLeave = (l, s) => ({ id: String(l._id), studentId: String(l.student), studentName: s?.name, className: s?.className, from: l.from, to: l.to, reason: l.reason, byName: l.byName });

// GET /api/calendar/leaves?date=YYYY-MM-DD  or ?studentId=
router.get('/leaves', staff, async (req, res) => {
  const q = {};
  if (typeof req.query.studentId === 'string') q.student = (await studentFor(req, req.query.studentId))._id;
  else {
    const date = isDayKey(req.query.date) ? req.query.date : dayKey();
    q.to = { $gte: date };
  }
  const rows = await Leave.find(q).sort({ from: 1 }).limit(300).populate('student', 'name className').lean();
  const allowed = allowedClasses(req.user);
  res.json({ leaves: rows.filter((l) => l.student && (!allowed || allowed.includes(l.student.className))).map((l) => shapeLeave(l, l.student)) });
});

router.post('/leaves', staff, async (req, res) => {
  const s = await studentFor(req, req.body?.studentId);
  const from = day(req.body?.from, 'तारीख');
  const to = day(req.body?.to || from, 'तारीख');
  if (to < from) throw new HttpError(400, 'छुट्टी की आख़िरी तारीख पहली तारीख से पहले नहीं हो सकती');
  const l = await Leave.create({ student: s._id, from, to, reason: str(req.body?.reason, 'कारण', { max: 120, optional: true }), byName: req.user.name });
  await audit(req, 'leave.add', `${s.name} ${from}..${to}`);
  res.status(201).json({ leave: shapeLeave(l, s) });
});

router.delete('/leaves/:id', staff, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'नहीं मिला');
  const l = await Leave.findById(req.params.id);
  if (!l) throw new HttpError(404, 'नहीं मिला');
  await studentFor(req, String(l.student));
  await l.deleteOne();
  res.json({ ok: true });
});

module.exports = router;
