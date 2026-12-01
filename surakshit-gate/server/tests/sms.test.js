// apitxt SMS OTP: pickup OTP by SMS, staff OTP login / forgot password, parent number check, DLT sendMsg
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { start, stop, reset, as, JPEG } = require('./helpers');
const config = require('../src/config');
const { notify } = require('../src/services/notify');
const User = require('../src/models/User');
const Message = require('../src/models/Message');

const fake = { calls: [], fail: null, server: null };
before(async () => {
  await start();
  await new Promise((resolve) => {
    fake.server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      const q = Object.fromEntries(u.searchParams);
      fake.calls.push({ path: u.pathname, q });
      res.setHeader('content-type', 'application/json');
      if (q.authkey !== 'test-key') { res.statusCode = 401; return res.end(JSON.stringify({ status: 'MISSING_AUTH' })); }
      if (fake.fail) return res.end(JSON.stringify(fake.fail));
      if (u.pathname === '/api/sendOTP') return res.end(JSON.stringify({ status: 'success', message: 'Sms OTP Sent Successfully', data: { request_id: `SMS-OTP-${fake.calls.length}`, mobile: `91${q.mobile}` } }));
      if (u.pathname === '/api/sendMsg') return res.end(JSON.stringify({ status: 'success', data: { request_id: `SMS-${fake.calls.length}` } }));
      res.statusCode = 404;
      res.end('{}');
    });
    fake.server.listen(0, '127.0.0.1', resolve);
  });
  Object.assign(config.sms, { key: 'test-key', base: `http://127.0.0.1:${fake.server.address().port}`, testTo: '' });
});
after(async () => {
  Object.assign(config.sms, { key: '', testTo: '', sender: '', route: '', peId: '' });
  config.sms.templates.arrival = '';
  config.messages.provider = 'demo';
  fake.server.close();
  await stop();
});
beforeEach(async () => {
  await reset();
  fake.calls = [];
  fake.fail = null;
  config.sms.testTo = '';
});
const otpCalls = () => fake.calls.filter((c) => c.path === '/api/sendOTP');
const add = async (admin, over = {}) => (await admin.post('/api/students').send({ name: 'आरव', className: '5A', guardianPhone: '9050735382', photo: JPEG, ...over }).expect(201)).body.student;

test('pickup OTP goes to the parent by SMS (apitxt sendOTP); the guard never sees it', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  const r = await guard.post('/api/pickups').send({ studentId: s.id, pickerName: 'राकेश', relation: 'चाचा', photo: JPEG }).expect(201);
  await notify.flush();
  const c = otpCalls();
  assert.equal(c.length, 1);
  assert.equal(c[0].q.mobile, '9050735382');
  const msg = await Message.findOne({ kind: 'pickup_request' });
  assert.equal(c[0].q.otp, msg.text.match(/OTP: (\d{4})/)[1], 'same OTP as in the parent message');
  assert.equal(JSON.stringify(r.body).includes(c[0].q.otp), false);
  assert.equal(r.body.pickup.otpSms.status, 'sent');
  // the SMS OTP is accepted at the gate once the parent says yes
  const token = msg.text.match(/\/p\/([A-Za-z0-9_-]+)/)[1];
  const parent = await as();
  await parent.post(`/api/public/pickup/${token}/decision`).send({ decision: 'yes' }).expect(200);
  await guard.post(`/api/pickups/${r.body.pickup.id}/verify`).send({ otp: c[0].q.otp }).expect(200);
});

test('pickup: wrong parent number -> SMS failed is shown, the pickup still works', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  fake.fail = { status: 'error', message: 'Invalid receiver 9050735382', code: 400 };
  const r = await guard.post('/api/pickups').send({ studentId: s.id, pickerName: 'राकेश', relation: 'चाचा', photo: JPEG }).expect(201);
  assert.equal(r.body.pickup.otpSms.status, 'failed');
  assert.equal(r.body.pickup.status, 'awaiting_parent');
});

test('staff: OTP login (forgot password) -> set a new password without the old one', async () => {
  const admin = await as('admin');
  const u = (await admin.get('/api/users').expect(200)).body.users.find((x) => x.username === 'guard');
  await admin.patch(`/api/users/${u.id}`).send({ mobile: '98765 43210' }).expect(200);
  const listed = (await admin.get('/api/users').expect(200)).body.users.find((x) => x.username === 'guard');
  assert.equal(listed.mobile, '98xxxxx210', 'number is masked in lists');

  const app = await as();
  // unknown user: same answer, nothing sent
  const unknown = await app.post('/api/auth/otp/request').send({ username: 'nobody' }).expect(200);
  assert.equal(unknown.body.sent, false);
  const r = await app.post('/api/auth/otp/request').send({ username: 'Guard' }).expect(200);
  assert.equal(r.body.sent, true);
  assert.equal(r.body.to, '98xxxxx210');
  const otp = otpCalls().at(-1).q.otp;
  assert.match(otp, /^\d{6}$/);
  // resend too fast is refused
  await app.post('/api/auth/otp/request').send({ username: 'guard' }).expect(429);
  // wrong OTP counts, right OTP logs in
  const w = await app.post('/api/auth/otp/verify').send({ username: 'guard', otp: otp === '000000' ? '111111' : '000000' }).expect(400);
  assert.equal(w.body.reason, 'WRONG_OTP');
  const ok = await app.post('/api/auth/otp/verify').send({ username: 'guard', otp }).expect(200);
  assert.equal(ok.body.user.canResetPassword, true);
  // single use
  await app.post('/api/auth/otp/verify').send({ username: 'guard', otp }).expect(400);
  // new password without the old one, then normal login works
  await app.post('/api/auth/password').send({ current: '', next: 'newpass123' }).expect(200);
  await (await as()).post('/api/auth/login').send({ username: 'guard', password: 'newpass123' }).expect(200);
  const me = (await app.get('/api/auth/me').expect(200)).body;
  assert.equal(me.user.canResetPassword, false);
  assert.equal(me.school.smsOtp, true);
});

test('staff OTP: locked after 5 wrong tries; expired OTP refused', async () => {
  await User.updateOne({ username: 'guard' }, { mobile: '9876543210' });
  const app = await as();
  await app.post('/api/auth/otp/request').send({ username: 'guard' }).expect(200);
  for (let i = 0; i < 5; i++) await app.post('/api/auth/otp/verify').send({ username: 'guard', otp: '00000' + i }).expect(400);
  const locked = await app.post('/api/auth/otp/verify').send({ username: 'guard', otp: otpCalls().at(-1).q.otp }).expect(423);
  assert.equal(locked.body.reason, 'OTP_LOCKED');
  await User.updateOne({ username: 'guard' }, { loginOtpSentAt: null });
  await app.post('/api/auth/otp/request').send({ username: 'guard' }).expect(200);
  await User.updateOne({ username: 'guard' }, { loginOtpExp: new Date(Date.now() - 1000) });
  const exp = await app.post('/api/auth/otp/verify').send({ username: 'guard', otp: otpCalls().at(-1).q.otp }).expect(410);
  assert.equal(exp.body.reason, 'OTP_EXPIRED');
});

test('parent number check by OTP; changing the number clears it; guard cannot do it', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post(`/api/students/${s.id}/verify-phone/send`).expect(403);
  await admin.post(`/api/students/${s.id}/verify-phone/send`).expect(200);
  const c = otpCalls().at(-1);
  assert.equal(c.q.mobile, '9050735382');
  assert.match(c.q.otp, /^\d{4}$/);
  const r = await admin.post(`/api/students/${s.id}/verify-phone`).send({ otp: c.q.otp }).expect(200);
  assert.ok(r.body.student.phoneVerifiedAt);
  const changed = await admin.patch(`/api/students/${s.id}`).send({ guardianPhone: '9876543210' }).expect(200);
  assert.equal(changed.body.student.phoneVerifiedAt, null);
});

test('test mode: SMS only to SMS_TEST_TO; admin test OTP; English errors', async () => {
  config.sms.testTo = '9050735382';
  const admin = await as('admin');
  const s = await add(admin, { guardianPhone: '9123456789' });
  const r = await admin.post(`/api/students/${s.id}/verify-phone/send`).set('x-sg-lang', 'en').expect(400);
  assert.equal(r.body.error, 'Test mode: OTP goes only to the test number');
  assert.equal(otpCalls().length, 0);
  const t = await admin.post('/api/admin/sms/test').send({ to: '9050735382' }).expect(200);
  assert.ok(t.body.requestId.startsWith('SMS-OTP-'));
  const st = (await admin.get('/api/admin/settings').expect(200)).body;
  assert.equal((st.sms || st.settings?.sms).enabled, true);
});

test('DLT sendMsg: arrival SMS copy only when the template is configured', async () => {
  config.messages.provider = 'auto';
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  assert.equal(fake.calls.filter((c) => c.path === '/api/sendMsg').length, 0, 'no DLT -> no sendMsg');
  Object.assign(config.sms, { sender: 'SCHOOL', route: '4', peId: 'PE1' });
  config.sms.templates.arrival = 'TPL1';
  await Message.deleteMany({});
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200); // repeat scan -> no new arrival message
  const s2 = await add(admin, { name: 'सिया', guardianPhone: '9050735382' });
  await guard.post('/api/gate/scan').send({ code: s2.qr }).expect(200);
  await notify.flush();
  const m = fake.calls.filter((c) => c.path === '/api/sendMsg');
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].q.mobiles, m[0].q.sender, m[0].q.route, m[0].q.template_id, m[0].q.pe_id], ['9050735382', 'SCHOOL', '4', 'TPL1', 'PE1']);
  config.messages.provider = 'demo';
});
