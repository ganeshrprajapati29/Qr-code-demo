// Card block, absent alert, left-inside alert, manual WhatsApp queue
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { start, stop, reset, as, JPEG } = require('./helpers');
const config = require('../src/config');
const { notify } = require('../src/services/notify');
const daily = require('../src/services/daily');
const Message = require('../src/models/Message');
const Student = require('../src/models/Student');
const Alert = require('../src/models/Alert');
const Setting = require('../src/models/Setting');
const Attendance = require('../src/models/Attendance');
const Pickup = require('../src/models/Pickup');
const { dayKey } = require('../src/utils/time');

before(async () => {
  await start();
});
after(async () => {
  config.messages.provider = 'demo';
  await stop();
});
beforeEach(async () => {
  await reset();
  config.messages.provider = 'demo';
});

const add = async (admin, over = {}) => (await admin.post('/api/students').send({ name: 'आरव', className: '5A', guardianPhone: '9876543210', photo: JPEG, ...over }).expect(201)).body.student;

test('card block: one button (admin & principal), red at gate + alert, new card has a new ID', async () => {
  const admin = await as('admin');
  const principal = await as('principal');
  const guard = await as('guard');
  const s = await add(admin);
  assert.match(s.cardNo, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  const b = (await principal.post(`/api/students/${s.id}/block-card`).expect(200)).body.student;
  assert.equal(b.cardBlocked, true);
  assert.equal(b.qr, undefined, 'blocked card cannot be printed');
  await principal.post(`/api/students/${s.id}/block-card`).expect(409);
  await guard.post(`/api/students/${s.id}/block-card`).expect(403);
  assert.ok(await Alert.exists({ type: 'card_blocked' }), 'L77');

  const red = await guard.post('/api/gate/scan').send({ code: s.qr }).expect(410);
  assert.equal(red.body.reason, 'CARD_REVOKED');
  assert.ok(await Alert.exists({ type: 'revoked_card' }), 'L81');
  assert.equal((await admin.get('/api/students/cards?class=5A').expect(200)).body.blocked, 1);

  const n = (await admin.post(`/api/students/${s.id}/new-card`).expect(200)).body.student;
  assert.equal(n.cardBlocked, false);
  assert.notEqual(n.cardNo, s.cardNo, 'new card ID');
  assert.notEqual(n.qr, s.qr);
  await guard.post('/api/gate/scan').send({ code: n.qr }).expect(200);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(410); // old one stays dead
});

test('absent alert: only children not scanned, not on leave, not on holidays; once a day', async () => {
  const admin = await as('admin');
  const teacher = await as('t5a');
  const guard = await as('guard');
  const came = await add(admin, { name: 'आया', guardianPhone: '9876500001' });
  const absent = await add(admin, { name: 'नहीं आया', guardianPhone: '9876500002' });
  const leave = await add(admin, { name: 'छुट्टी', guardianPhone: '9876500003' });
  const other = await add(admin, { name: 'Other', className: '6B', guardianPhone: '9876500004' });
  await Setting.updateOne({ _id: 'main' }, { weeklyOff: [] }, { upsert: true });
  await guard.post('/api/gate/scan').send({ code: came.qr }).expect(200);
  const today = dayKey();
  await teacher.post('/api/calendar/leaves').send({ studentId: leave.id, from: today, to: today, reason: 'शादी' }).expect(201);
  await teacher.post('/api/calendar/leaves').send({ studentId: other.id, from: today }).expect(403); // not her class

  const r = (await admin.post('/api/admin/jobs/absent').expect(200)).body;
  assert.equal(r.ran, true);
  assert.equal(r.messaged, 2); // "नहीं आया" + 6B child
  assert.equal(r.onLeave, 1);
  await notify.flush();
  const msgs = await Message.find({ kind: 'absent' });
  assert.deepEqual(msgs.map((m) => m.to).sort(), ['9876500002', '9876500004']);
  assert.match(msgs[0].text, /स्कूल नहीं पहुँचे/);

  const again = (await admin.post('/api/admin/jobs/absent').expect(200)).body;
  assert.equal(again.reason, 'ALREADY_DONE');
  assert.equal(await Message.countDocuments({ kind: 'absent' }), 2, 'never twice a day');

  const rep = (await admin.get('/api/reports/today').expect(200)).body;
  assert.equal(rep.totals.onLeave, 1);
  assert.ok(!rep.classes.find((c) => c.className === '5A').absentList.some((x) => x.name === 'छुट्टी'), 'L121');

  // holiday: nothing is sent
  await mongoose.connection.db.collection('dailyjobs').deleteMany({});
  await admin.post('/api/calendar/holidays').send({ date: today, name: 'दिवाली' }).expect(201);
  const h = (await admin.post('/api/admin/jobs/absent').expect(200)).body;
  assert.equal(h.reason, 'HOLIDAY');
  assert.equal(await Message.countDocuments({ kind: 'absent' }), 2);
  // weekly off
  await mongoose.connection.db.collection('holidays').deleteMany({});
  const wd = new Date(`${today}T06:00:00Z`).getUTCDay();
  await admin.put('/api/admin/settings').send({ weeklyOff: [wd] }).expect(200);
  assert.equal((await admin.post('/api/admin/jobs/absent').expect(200)).body.reason, 'WEEKLY_OFF');
  // not before the set time (scheduler path)
  await admin.put('/api/admin/settings').send({ weeklyOff: [], absentAlertTime: '23:59' }).expect(200);
  assert.equal((await daily.runAbsent({ now: new Date(`${today}T08:00:00+05:30`) })).reason, 'NOT_YET');
});

test('left inside: children without exit scan after home time are listed for the principal', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const a = await add(admin, { name: 'घर गया', guardianPhone: '9876500011' });
  const b = await add(admin, { name: 'अंदर रह गया', guardianPhone: '9876500012' });
  for (const s of [a, b]) await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await guard.post('/api/gate/exit').send({ studentId: a.id }).expect(200);

  await admin.put('/api/admin/settings').send({ dismissalTime: '13:00', leftInsideAfterMin: 30 }).expect(200);
  assert.equal((await daily.runLeftInside({ now: new Date(`${dayKey()}T13:10:00+05:30`) })).reason, 'NOT_YET');
  const r = (await admin.post('/api/admin/jobs/left-inside').expect(200)).body;
  assert.equal(r.count, 1);
  assert.equal(r.list[0].name, 'अंदर रह गया');
  const al = await Alert.findOne({ type: 'left_inside' });
  assert.match(al.text, /अंदर रह गया \(5A/);
  assert.match(al.textEn, /1 children have no exit scan/);

  await admin.put('/api/admin/settings').send({ dismissalTime: '00:00', leftInsideAfterMin: 5 }).expect(200);
  const rep = (await admin.get('/api/reports/today').expect(200)).body;
  assert.equal(rep.afterClose, true);
  assert.deepEqual(rep.leftInside.map((x) => x.name), ['अंदर रह गया']);
});

test('No WhatsApp API: message waits in the office WhatsApp queue', async () => {
  config.messages.provider = 'auto';
  const admin = await as('admin');
  const principal = await as('principal');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  const m = await Message.findOne({ kind: 'arrival' });
  assert.equal(m.provider, 'manual');
  assert.equal(m.status, 'pending');
  await guard.get('/api/admin/messages/manual').expect(403); // guard never sees parent texts (OTP)
  const q = (await principal.get('/api/admin/messages/manual').expect(200)).body.messages;
  assert.equal(q.length, 1);
  assert.ok(q[0].waUrl.startsWith('https://wa.me/919876543210?text='), 'L225');
  await principal.post(`/api/admin/messages/${q[0].id}/manual-sent`).expect(200);
  await principal.post(`/api/admin/messages/${q[0].id}/manual-sent`).expect(409);
  assert.equal((await Message.findById(m._id)).status, 'sent');

});

