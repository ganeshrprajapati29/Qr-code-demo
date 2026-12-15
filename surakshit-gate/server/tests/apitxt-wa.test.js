// apitxt WhatsApp templates: right template + variables + photo for every parent message; fallbacks
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { start, stop, reset, as, JPEG } = require('./helpers');
const config = require('../src/config');
const { notify } = require('../src/services/notify');
const Message = require('../src/models/Message');
const Setting = require('../src/models/Setting');

const fake = { calls: [], reply: null, server: null };
before(async () => {
  await start();
  await new Promise((resolve) => {
    fake.server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        fake.calls.push({ path: req.url, body });
        res.setHeader('content-type', 'application/json');
        if (req.url.startsWith('/api/sendOTP')) return res.end(JSON.stringify({ status: 'success', data: { request_id: 'SMS-OTP-1' } }));
        const r = typeof fake.reply === 'function' ? fake.reply(body) : fake.reply;
        res.end(JSON.stringify(r || { status: 200, message: 'success', request_id: `WA_${fake.calls.length}`, total_contacts: 1 }));
      });
    });
    fake.server.listen(0, '127.0.0.1', resolve);
  });
  Object.assign(config.sms, { key: 'test-key', base: `http://127.0.0.1:${fake.server.address().port}`, testTo: '' });
});
after(async () => {
  Object.assign(config.sms, { key: '', testTo: '' });
  Object.assign(config.apitxtWa, { project: '', testTo: '' });
  config.messages.provider = 'demo';
  fake.server.close();
  await stop();
});
const TPL = {
  arrivalPhoto: { name: 'school_persent_photo', lang: 'en' },
  arrival: { name: 'school', lang: 'en_US' },
  status: { name: 'school_status', lang: 'en_US' },
  pickupDone: { name: 'school_pickup', lang: 'en' },
};
beforeEach(async () => {
  await reset();
  fake.calls = [];
  fake.reply = null;
  Object.assign(config.apitxtWa, { project: 'PROJ_test1', testTo: '' });
  config.messages.provider = 'auto';
  await Setting.updateOne({ _id: 'main' }, { $set: { waTemplates: TPL, schoolName: 'Demo School' } }, { upsert: true });
});
const wa = () => fake.calls.filter((c) => c.path === '/api/sendWA').map((c) => c.body);
const add = async (admin, over = {}) => (await admin.post('/api/students').send({ name: 'Aarav', className: '5A', guardianName: 'Sunita', guardianPhone: '9050735382', photo: JPEG, ...over }).expect(201)).body.student;

test('arrival -> photo template with the child photo as header, variables in order', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  const [c] = wa();
  assert.equal(c.authkey, 'test-key');
  assert.equal(c.project_ref_id, 'PROJ_test1');
  assert.equal(c.template_name, 'school_persent_photo');
  assert.equal(c.language, 'en');
  assert.equal(c.mobiles, '919050735382');
  assert.equal(c.body_params.length, 4);
  assert.deepEqual([c.body_params[0], c.body_params[1], c.body_params[3]], ['Sunita', 'Aarav (Class 5A)', 'Demo School']);
  assert.match(c.body_params[2], /\d{1,2}:\d{2}/);
  assert.match(c.header_image_url, /^https:\/\/gate\.example\.test\/api\/public\/m\/students\//);
  // the photo link really serves the photo (that is what WhatsApp downloads)
  const path = c.header_image_url.replace('https://gate.example.test', '');
  const img = await (await as()).get(path).expect(200);
  assert.match(img.headers['content-type'], /image\/jpeg/);
  const m = await Message.findOne({ kind: 'arrival' });
  assert.equal(m.status, 'sent');
  assert.equal(m.provider, 'apitxt');
  assert.ok(m.providerId.startsWith('WA_'));
});

test('no photo -> plain arrival template; exit -> status template', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin, { photo: undefined });
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  assert.equal(wa()[0].template_name, 'school');
  assert.equal(wa()[0].header_image_url, 'https://gate.example.test/api/public/wa-header.png', 'no photo -> default header image');
  await guard.post('/api/gate/exit').send({ studentId: s.id }).expect(200);
  await notify.flush();
  const c = wa()[1];
  assert.equal(c.template_name, 'school_status');
  assert.equal(c.body_params.length, 6);
  assert.match(c.body_params[2], /Left school with parent/);
  assert.match(c.body_params[3], /\d{2} \w{3} \d{4}/);
});

test('pickup request (link + OTP in the status) and pickup done template', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  const r = await guard.post('/api/pickups').send({ studentId: s.id, pickerName: 'Rakesh', relation: 'Uncle', photo: JPEG }).expect(201);
  await notify.flush();
  const req = wa().find((c) => /PICKUP REQUEST/.test(c.body_params[2]));
  assert.ok(req, 'pickup request sent with the status template');
  assert.ok(!/[\n\t]/.test(req.body_params.join('')), 'no new lines in WhatsApp variables');
  const otp = req.body_params[2].match(/OTP (\d{4})/)[1];
  const token = req.body_params[2].match(/\/p\/([A-Za-z0-9_-]+)/)[1];
  await (await as()).post(`/api/public/pickup/${token}/decision`).send({ decision: 'yes' }).expect(200);
  await guard.post(`/api/pickups/${r.body.pickup.id}/verify`).send({ otp }).expect(200);
  await notify.flush();
  const done = wa().find((c) => c.template_name === 'school_pickup');
  assert.deepEqual([done.body_params[0], done.body_params[1]], ['Sunita', 'Aarav (Class 5A)']);
  assert.match(done.body_params[2], /Rakesh/);
});

test('template not approved yet (203) -> message waits in the office queue; wrong number (202) -> failed', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  fake.reply = { status: 203, message: 'Template not found or not approved.' };
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  const m = await Message.findOne({ kind: 'arrival' });
  assert.equal(m.status, 'pending');
  assert.equal(m.provider, 'manual');
  assert.match(m.error, /not approved/);
  const st = (await admin.get('/api/admin/settings').expect(200)).body.settings;
  assert.match(st.waApitxt.lastError, /not approved/);

  fake.reply = { status: 202, message: 'No valid mobile numbers found.' };
  await guard.post('/api/gate/exit').send({ studentId: s.id }).expect(200);
  await notify.flush();
  assert.equal((await Message.findOne({ kind: 'exit' })).status, 'failed');
});

test('test mode: only the test number gets WhatsApp; settings + test button', async () => {
  config.apitxtWa.testTo = '9050735382';
  const admin = await as('admin');
  const guard = await as('guard');
  const other = await add(admin, { name: 'Siya', guardianPhone: '9123456789' });
  await guard.post('/api/gate/scan').send({ code: other.qr }).expect(200);
  await notify.flush();
  assert.equal(wa().length, 0);
  assert.equal((await Message.findOne({ kind: 'arrival' })).status, 'skipped');

  // bad template name refused, good one saved
  await admin.put('/api/admin/settings').send({ waTemplates: { status: { name: 'School Status!' } } }).expect(400);
  const saved = await admin.put('/api/admin/settings').send({ waTemplates: { status: { name: 'school_update_v2', lang: 'en_US' } } }).expect(200);
  assert.equal(saved.body.settings.waApitxt.templates.status.name, 'school_update_v2');
  const t = await admin.post('/api/admin/wa/test').send({ template: 'arrivalPhoto', to: '9050735382' }).expect(200);
  assert.equal(t.body.withPhoto, true);
  assert.equal(wa().at(-1).template_name, 'school_persent_photo');
  await (await as('guard')).post('/api/admin/wa/test').send({ template: 'status' }).expect(403);
});

test('demo mode never calls apitxt WhatsApp', async () => {
  config.messages.provider = 'demo';
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  assert.equal(wa().length, 0);
});

test('installer template names (name:lang) are used when Settings is empty; Meta per-number failure is shown', async () => {
  await Setting.updateOne({ _id: 'main' }, { $set: { waTemplates: {} } });
  const saved = { ...config.apitxtWa.templates };
  Object.assign(config.apitxtWa.templates, { arrivalPhoto: 'school_persent_:en', arrival: 'school:en_US' });
  try {
    const admin = await as('admin');
    const guard = await as('guard');
    const s = await add(admin);
    await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
    await notify.flush();
    assert.deepEqual([wa()[0].template_name, wa()[0].language], ['school_persent_', 'en']);
    assert.ok(wa()[0].header_image_url);

    // apitxt says "failed" for the number (Meta #100): not marked sent, goes to the office queue with the reason
    fake.reply = { status: 400, message: 'failed', sent: 0, failed: 1, details: [{ mobile: '919050735382', status: 'Failed', message_id: null, error: '100: (#100) Invalid parameter' }] };
    const s2 = await add(admin, { name: 'Kabir', photo: undefined });
    await guard.post('/api/gate/scan').send({ code: s2.qr }).expect(200);
    await notify.flush();
    assert.deepEqual([wa()[1].template_name, wa()[1].language], ['school', 'en_US']);
    const m = await Message.findOne({ kind: 'arrival', student: s2.id });
    assert.equal(m.status, 'pending');
    assert.match(m.error, /Invalid parameter/);

    // success with Meta message id
    fake.reply = { status: 200, message: 'success', request_id: 'TXN_1', sent: 1, details: [{ status: 'Sent', message_id: 'wamid.ABC', error: null }] };
    await guard.post('/api/gate/exit').send({ studentId: s.id }).expect(200); // exit -> status template (not set) -> no WhatsApp
    const s3 = await add(admin, { name: 'Diya' });
    await guard.post('/api/gate/scan').send({ code: s3.qr }).expect(200);
    await notify.flush();
    assert.equal((await Message.findOne({ kind: 'arrival', student: s3.id })).providerId, 'wamid.ABC');
  } finally {
    Object.assign(config.apitxtWa.templates, saved);
  }
});

test('photo template not found (203) -> same message goes with the text template; several test numbers', async () => {
  config.apitxtWa.testTo = '9123456780,9050735382';
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  fake.reply = (b) => (b.template_name === 'school_persent_photo' ? { status: 203, message: 'Template not found or not approved.' } : null);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  assert.deepEqual(wa().map((c) => c.template_name), ['school_persent_photo', 'school']);
  const m = await Message.findOne({ kind: 'arrival' });
  assert.equal(m.status, 'sent');
  assert.deepEqual(m.channels, ['whatsapp:school']);
  // a number outside the test list is skipped
  const other = await add(admin, { name: 'Siya', guardianPhone: '9123456789' });
  await guard.post('/api/gate/scan').send({ code: other.qr }).expect(200);
  await notify.flush();
  assert.equal((await Message.findOne({ kind: 'arrival', student: other.id })).status, 'skipped');
});

test('Settings "check templates": approved / not found / empty, nothing sent to a real number', async () => {
  await Setting.updateOne({ _id: 'main' }, { $set: { 'waTemplates.pickupDone': { name: '', lang: '' } } });
  fake.reply = (b) => (b.template_name === 'school_status' ? { status: 203, message: 'Template not found or not approved.' } : { status: 202, message: 'No valid mobile numbers found.' });
  const admin = await as('admin');
  const r = (await admin.get('/api/admin/wa/check').expect(200)).body.templates;
  assert.equal(r.arrivalPhoto.ok, true);
  assert.equal(r.arrival.ok, true);
  assert.equal(r.status.reason, 'not_found');
  assert.equal(r.pickupDone.reason, 'empty');
  assert.ok(wa().every((c) => c.mobiles === '12'));
  await (await as('guard')).get('/api/admin/wa/check').expect(403);
});

test('made-up demo numbers (90000XXXXX) never use WhatsApp credit; real numbers do', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const demo = await add(admin, { name: 'Demo', guardianPhone: '9000010005' });
  const real = await add(admin, { name: 'Real', guardianPhone: '9123456789' });
  await guard.post('/api/gate/scan').send({ code: demo.qr }).expect(200);
  await guard.post('/api/gate/scan').send({ code: real.qr }).expect(200);
  await notify.flush();
  assert.equal(wa().length, 1);
  assert.equal(wa()[0].mobiles, '919123456789');
  const d = await Message.findOne({ student: demo.id });
  assert.equal(d.status, 'skipped');
  assert.match(d.error, /Demo number/);
});

// ---- WhatsApp-only: OTP + staff alerts ----
const Pickup = require('../src/models/Pickup');
const Attendance = require('../src/models/Attendance');
const User = require('../src/models/User');
const sendOtp = () => fake.calls.filter((c) => c.path.startsWith('/api/sendOTP'));

test('pickup OTP goes in the WhatsApp message AND by SMS; WhatsApp fails -> SMS still goes', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  const r = (await guard.post('/api/pickups').send({ studentId: s.id, pickerName: 'Rakesh', relation: 'Uncle', photo: JPEG }).expect(201)).body.pickup;
  assert.equal(sendOtp().length, 1, 'OTP SMS too');
  assert.equal((await Pickup.findById(r.id)).otpSms.status, 'sent');
  await notify.flush();
  assert.equal((await Message.findOne({ kind: 'pickup_request' })).status, 'sent');

  // a new pickup where WhatsApp fails (no balance) -> OTP by SMS
  await Pickup.deleteMany({});
  fake.reply = { status: 301, message: 'Insufficient balance' };
  const r2 = (await guard.post('/api/pickups').send({ studentId: s.id, pickerName: 'Rakesh', relation: 'Uncle', photo: JPEG }).expect(201)).body.pickup;
  assert.equal(sendOtp().length, 2);
  assert.equal((await Pickup.findById(r2.id)).otpSms.status, 'sent');
  await notify.flush();
  const m = await Message.findOne({ kind: 'pickup_request' }).sort({ createdAt: -1 });
  assert.equal(m.provider, 'manual');
});

test('login OTP: WhatsApp OTP template (code in body + copy button) AND SMS; template not set -> SMS', async () => {
  await User.updateOne({ username: 'principal' }, { mobile: '9123456780' });
  await Setting.updateOne({ _id: 'main' }, { $set: { 'waTemplates.otp': { name: 'school_otp', lang: 'en' } } });
  const r = (await (await as()).post('/api/auth/otp/request').send({ username: 'principal' }).expect(200)).body;
  const [c] = wa();
  assert.equal(c.template_name, 'school_otp');
  assert.equal(c.mobiles, '919123456780');
  assert.match(c.body_params[0], /^\d{6}$/);
  assert.deepEqual(c.url_buttons, [c.body_params[0]]);
  assert.equal(c.header_image_url, undefined, 'no header image on the OTP template');
  assert.equal(sendOtp().length, 1);
  assert.equal(r.channel, 'whatsapp+sms');
  const m = await Message.findOne({ kind: 'otp' });
  assert.equal(m.status, 'sent');
  assert.equal(m.text.includes(c.body_params[0]), false, 'OTP never stored in the message log');
  await (await as()).post('/api/auth/otp/verify').send({ username: 'principal', otp: c.body_params[0] }).expect(200);

  // no OTP template -> SMS
  fake.calls = [];
  await Setting.updateOne({ _id: 'main' }, { $set: { 'waTemplates.otp': { name: '', lang: '' } } });
  await User.updateOne({ username: 'principal' }, { loginOtpSentAt: null });
  await (await as()).post('/api/auth/otp/request').send({ username: 'principal' }).expect(200);
  assert.equal(wa().length, 0);
  assert.equal(sendOtp().length, 1);
});

test('staff alerts go on WhatsApp (status template) to admin/principal mobiles; demo numbers skipped', async () => {
  await User.updateOne({ username: 'principal' }, { mobile: '9123456780' });
  await User.updateOne({ username: 'admin' }, { mobile: '9000012345' }); // made-up demo number
  const admin = await as('admin');
  const s = await add(admin);
  fake.calls = [];
  await (await as('principal')).post(`/api/students/${s.id}/block-card`).expect(200);
  await notify.flush();
  const calls = wa().filter((c) => c.template_name === 'school_status');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].mobiles, '919123456780');
  assert.equal(calls[0].body_params[0], 'Principal');
  assert.match(calls[0].body_params[2], /^ALERT: /);
  const msgs = await Message.find({ kind: 'staff_alert' });
  assert.deepEqual(msgs.map((m) => m.status).sort(), ['sent', 'skipped']);
});

test('templates with an IMAGE header: default image when the child has no photo; refused photo -> default image', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin, { photo: undefined });
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await guard.post('/api/gate/exit').send({ studentId: s.id }).expect(200);
  await notify.flush();
  const exit = wa().find((c) => c.template_name === 'school_status');
  assert.equal(exit.header_image_url, 'https://gate.example.test/api/public/wa-header.png');
  const img = await (await as()).get('/api/public/wa-header.png').expect(200);
  assert.match(img.headers['content-type'], /image\/png/);

  // the child photo link is refused by Meta -> same message again with the default image
  fake.calls = [];
  const s2 = await add(admin, { name: 'Diya', guardianPhone: '9123456781' });
  fake.reply = (b) => (b.header_image_url.includes('/m/students/')
    ? { status: 400, message: 'failed', details: [{ status: 'Failed', error: '100: (#100) Param template.components.parameters.image.link is not a valid URI.' }] }
    : null);
  await guard.post('/api/gate/scan').send({ code: s2.qr }).expect(200);
  await notify.flush();
  const calls = wa();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].header_image_url, 'https://gate.example.test/api/public/wa-header.png');
  assert.equal((await Message.findOne({ kind: 'arrival', to: '9123456781' })).status, 'sent');
});

test('exit with photo + OTP: guard cannot skip OTP; name optional; gate photo is the WhatsApp header; OTP also by SMS', async () => {
  await Setting.updateOne({ _id: 'main' }, { $set: { exitOtp: true, dismissalTime: '00:00', repeatGraceMin: 0 } });
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await Attendance.updateOne({}, { inAt: new Date(Date.now() - 60000) });
  const scan = (await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200)).body;
  assert.equal(scan.exitOtp, true);
  assert.equal(scan.event, 'inside');
  assert.equal(scan.repeat.morning, false, 'home time -> the app starts photo + OTP by itself');
  const no = await guard.post('/api/gate/exit').send({ studentId: s.id }).expect(403);
  assert.equal(no.body.reason, 'EXIT_OTP');

  fake.calls = [];
  const p = (await guard.post('/api/pickups').send({ studentId: s.id, photo: JPEG }).expect(201)).body.pickup;
  await notify.flush();
  const req = wa().find((c) => /PICKUP REQUEST/.test(c.body_params[2]));
  assert.match(req.body_params[2], /Person at gate/);
  assert.match(req.header_image_url, /\/api\/public\/m\/pickups\//, 'the photo taken at the gate goes to the parent');
  assert.equal(sendOtp().length, 1, 'OTP by SMS too');
  assert.equal(p.status, 'awaiting_parent');
});
