// Daily safety checks:
//  1) "बच्चा नहीं आया"  - at the school's set time, parents of children not scanned get a message
//                         (not on weekly off / holidays / for children on leave)
//  2) "अंदर रह गया"     - home time + N minutes: children without an exit scan -> list to principal/admin
const Setting = require('../models/Setting');
const Student = require('../models/Student');
const Attendance = require('../models/Attendance');
const Holiday = require('../models/Holiday');
const Leave = require('../models/Leave');
const DailyJob = require('../models/DailyJob');
const { dayKey, hhmm, clock } = require('../utils/time');
const { notify } = require('./notify');
const { raise } = require('./alerts');

function addMinutes(hm, min) {
  const [h, m] = hm.split(':').map(Number);
  const t = Math.min(23 * 60 + 59, h * 60 + m + min);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

const weekday = (date) => new Date(`${date}T06:00:00Z`).getUTCDay(); // date is an India day key

async function dayInfo(date, settings) {
  const s = settings || (await Setting.get());
  const holiday = await Holiday.findOne({ date }).lean();
  const weeklyOff = (s.weeklyOff || []).includes(weekday(date));
  return { schoolDay: !holiday && !weeklyOff, holiday: holiday?.name || null, weeklyOff };
}

async function leaveIds(date) {
  const rows = await Leave.find({ from: { $lte: date }, to: { $gte: date } }).select('student').lean();
  return new Set(rows.map((r) => String(r.student)));
}

// claim the job for today; false if it already ran (survives restarts and parallel runs)
async function claim(job, date) {
  try {
    await DailyJob.create({ job, date });
    return true;
  } catch (e) {
    if (e.code === 11000) return false;
    throw e;
  }
}

async function runAbsent({ force = false, now = new Date() } = {}) {
  const s = await Setting.get();
  const date = dayKey(now);
  if (!force && (!s.absentAlertEnabled || hhmm(now) < s.absentAlertTime)) return { ran: false, reason: 'NOT_YET' };
  const info = await dayInfo(date, s);
  if (!info.schoolDay) return { ran: false, reason: info.holiday ? 'HOLIDAY' : 'WEEKLY_OFF', holiday: info.holiday };
  if (!(await claim('absent', date))) {
    const prev = await DailyJob.findOne({ job: 'absent', date }).lean();
    return { ran: false, reason: 'ALREADY_DONE', ...prev?.result };
  }
  const [students, came, onLeave] = await Promise.all([
    Student.find({ active: true }),
    Attendance.distinct('student', { date }),
    leaveIds(date),
  ]);
  const cameSet = new Set(came.map(String));
  const absent = students.filter((st) => !cameSet.has(String(st._id)) && !onLeave.has(String(st._id)));
  const time = s.absentAlertTime;
  const label = clock(new Date(`${date}T${time}:00+05:30`));
  for (const st of absent) await notify({ student: st, kind: 'absent', data: { name: st.name, cls: st.className, time: label } });
  const result = { messaged: absent.length, onLeave: students.filter((st) => onLeave.has(String(st._id)) && !cameSet.has(String(st._id))).length };
  await DailyJob.updateOne({ job: 'absent', date }, { result });
  if (absent.length) await raise('absent_summary', {}, { n: absent.length, time: label, leave: result.onLeave }, 'absent_summary', { notifyStaff: false });
  return { ran: true, ...result };
}

async function leftInsideList(date) {
  const rows = await Attendance.find({ date, outAt: null }).populate('student', 'name className rollNo active').sort({ className: 1, inAt: 1 }).lean();
  return rows.filter((r) => r.student?.active).map((r) => ({ id: String(r.student._id), name: r.student.name, className: r.student.className, rollNo: r.student.rollNo, inAt: r.inAt }));
}

async function runLeftInside({ force = false, now = new Date() } = {}) {
  const s = await Setting.get();
  const date = dayKey(now);
  const due = addMinutes(s.dismissalTime, s.leftInsideAfterMin);
  if (!force && (!s.leftInsideEnabled || hhmm(now) < due)) return { ran: false, reason: 'NOT_YET', due };
  const info = await dayInfo(date, s);
  if (!info.schoolDay && !force) return { ran: false, reason: info.holiday ? 'HOLIDAY' : 'WEEKLY_OFF' };
  if (!force && !(await claim('left_inside', date))) return { ran: false, reason: 'ALREADY_DONE' };
  const list = await leftInsideList(date);
  if (list.length) {
    const shown = list.slice(0, 40).map((x) => `${x.name} (${x.className}, ${clock(x.inAt)})`).join(', ') + (list.length > 40 ? ' …' : '');
    await raise('left_inside', {}, { n: list.length, min: s.leftInsideAfterMin, list: shown });
  }
  await DailyJob.updateOne({ job: 'left_inside', date }, { result: { count: list.length } }, { upsert: true });
  return { ran: true, count: list.length, list };
}

module.exports = { runAbsent, runLeftInside, leftInsideList, dayInfo, leaveIds, addMinutes };
