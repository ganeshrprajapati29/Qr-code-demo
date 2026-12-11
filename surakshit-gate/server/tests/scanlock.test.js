// Duplicate scan prevention: one card held in front of the camera / sent twice = ONE entry, ONE message
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, reset, as, JPEG, sleep } = require('./helpers');
const { notify } = require('../src/services/notify');
const Attendance = require('../src/models/Attendance');
const Message = require('../src/models/Message');
const Alert = require('../src/models/Alert');

before(start);
after(async () => { process.env.SCAN_LOCK_MS = '0'; await stop(); });
beforeEach(async () => { await reset(); process.env.SCAN_LOCK_MS = '300'; });

test('same card 3 times at once / quickly -> one arrival, one message, rest marked duplicate', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = (await admin.post('/api/students').send({ name: 'आरव', className: '5A', guardianPhone: '9876543210', photo: JPEG }).expect(201)).body.student;
  const all = await Promise.all([1, 2, 3].map(() => guard.post('/api/gate/scan').send({ code: s.qr })));
  all.forEach((r) => assert.equal(r.status, 200));
  assert.equal(all.filter((r) => r.body.event === 'arrived' && !r.body.duplicate).length, 1);
  assert.equal(all.filter((r) => r.body.duplicate).length, 2);
  const later = await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  assert.equal(later.body.duplicate, true, 'still inside the lock window');
  await notify.flush();
  assert.equal(await Message.countDocuments({ kind: 'arrival' }), 1);
  const att = await Attendance.findOne({});
  assert.equal(att.scans, 1);
  assert.equal(att.repeatScans.length, 0);
  // after the lock window a real second scan counts again
  await sleep(350);
  const again = await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  assert.equal(again.body.duplicate, undefined);
  assert.equal(again.body.repeat.count, 2);
  assert.equal(await Message.countDocuments({ kind: 'arrival' }), 1);
});

test('unknown card held in front -> one alert only', async () => {
  const guard = await as('guard');
  const code = require('../src/services/cards').PREFIX + 'zzzzzzzzzzzzzzzzzzzzzzzz';
  const rs = await Promise.all([1, 2, 3].map(() => guard.post('/api/gate/scan').send({ code })));
  assert.ok(rs.every((r) => r.status === rs[0].status && r.status >= 400));
  assert.equal(rs[0].status, 404);
  assert.equal(await Alert.countDocuments({ type: 'unknown_card' }), 1);
});
