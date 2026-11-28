// Card block, absent alert, left-inside alert, Telegram bot, manual WhatsApp queue
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const mongoose = require('mongoose');
const { start, stop, reset, as, JPEG } = require('./helpers');
const config = require('../src/config');
const { notify } = require('../src/services/notify');
const telegram = require('../src/services/telegram');
const daily = require('../src/services/daily');
const Message = require('../src/models/Message');
const Student = require('../src/models/Student');
const Alert = require('../src/models/Alert');
const Setting = require('../src/models/Setting');
const Attendance = require('../src/models/Attendance');
const Pickup = require('../src/models/Pickup');
const { dayKey } = require('../src/utils/time');

// ---- fake Telegram Bot API ----
const tg = { calls: [], fail: null, server: null };
function fakeTelegram() {
  return new Promise((resolve) => {
    tg.server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('latin1');
        const method = req.url.split('/').pop();
        let body = {};
        if ((req.headers['content-type'] || '').includes('json')) body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        else for (const m of raw.matchAll(/name="([^"]+)"\r\n\r\n([^\r]*)/g)) body[m[1]] = m[2];
        tg.calls.push({ method, body });
        res.setHeader('content-type', 'application/json');
        if (tg.fail && tg.fail(method, body)) return res.end(JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }));
        if (method === 'getMe') return res.end(JSON.stringify({ ok: true, result: { id: 1, is_bot: true, username: 'test_gate_bot' } }));
        res.end(JSON.stringify({ ok: true, result: method === 'getUpdates' ? [] : { message_id: tg.calls.length } }));
      });
    });
    tg.server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${tg.server.address().port}`));
  });
}

before(async () => {
  await start();
  config.telegram.apiBase = await fakeTelegram();
  config.telegram.token = 'TEST:TOKEN';
  config.telegram.polling = false;
});
after(async () => {
  config.telegram.token = '';
  config.messages.provider = 'demo';
  tg.server.close();
  await stop();
});
beforeEach(async () => {
  await reset();
  tg.calls = [];
  tg.fail = null;
  config.messages.provider = 'demo';
});

const add = async (admin, over = {}) => (await admin.post('/api/students').send({ name: 'आरव', className: '5A', guardianPhone: '9876543210', photo: JPEG, ...over }).expect(201)).body.student;
const startUpdate = (chatId, text, name = 'Papa') => ({ message: { chat: { id: chatId, type: 'private' }, from: { first_name: name }, text } });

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

test('Telegram: parent joins by link, gets messages; pickup photo with YES/NO buttons', async () => {
  config.messages.provider = 'auto';
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  const inv = (await admin.get(`/api/students/${s.id}/telegram`).expect(200)).body;
  assert.equal(inv.botReady, true);
  const code = inv.link.match(/start=(p_[A-Za-z0-9_-]+)$/)[1];
  assert.ok(inv.link.startsWith('https://t.me/test_gate_bot?start=p_'), 'L170');
  assert.ok(inv.waUrl.startsWith('https://wa.me/919876543210?text='), 'L171');

  await telegram.handleUpdate(startUpdate(111, `/start ${code}`, 'आरव के पापा'));
  await telegram.handleUpdate(startUpdate(222, '/start p_wrongcodewrong'));
  const st = await Student.findById(s.id);
  assert.deepEqual(st.telegramChats.map((c) => c.chatId), ['111']);
  assert.ok(tg.calls.some((c) => c.method === 'sendMessage' && c.body.chat_id === '111' && /जुड़ गए/.test(c.body.text)), 'L177');
  assert.ok(tg.calls.some((c) => c.method === 'sendMessage' && c.body.chat_id === '222' && /सही नहीं/.test(c.body.text)), 'L178');

  tg.calls = [];
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  const arr = await Message.findOne({ kind: 'arrival' });
  assert.equal(arr.provider, 'telegram');
  assert.equal(arr.status, 'delivered');
  assert.ok(tg.calls.some((c) => c.method === 'sendMessage' && c.body.chat_id === '111' && /पहुँच गए/.test(c.body.text)), 'L186');

  // pickup: photo + buttons; button from another chat is refused; from the parent = YES
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  const p = (await guard.post('/api/pickups').send({ studentId: s.id, pickerName: 'राकेश', relation: 'चाचा', photo: JPEG }).expect(201)).body.pickup;
  await notify.flush();
  const photo = tg.calls.find((c) => c.method === 'sendPhoto');
  assert.ok(photo && photo.body.chat_id === '111', 'L193');
  assert.match(photo.body.reply_markup, new RegExp(`pk:${p.id}:y`));
  await telegram.handleUpdate({ callback_query: { id: 'x1', data: `pk:${p.id}:y`, from: { id: 999 }, message: { chat: { id: 999 }, message_id: 5 } } });
  assert.equal((await Pickup.findById(p.id)).status, 'awaiting_parent', 'stranger cannot approve');
  await telegram.handleUpdate({ callback_query: { id: 'x2', data: `pk:${p.id}:y`, from: { id: 111 }, message: { chat: { id: 111 }, message_id: 6 } } });
  const after = await Pickup.findById(p.id);
  assert.equal(after.status, 'approved');
  assert.ok(after.linkOpenedAt, 'counts as seen');
  assert.equal((await Message.findById(after.message)).status, 'read');
  // the guard still needs the OTP (in the Telegram message)
  const otp = (await Message.findById(after.message)).text.match(/OTP: (\d{4})/)[1];
  await guard.post(`/api/pickups/${p.id}/verify`).send({ otp }).expect(200);

  // /stop disconnects
  await telegram.handleUpdate(startUpdate(111, '/stop'));
  assert.equal((await Student.findById(s.id)).telegramChats.length, 0);
});

test('No Telegram: message waits in the office WhatsApp queue; Telegram failure falls back there', async () => {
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

  // linked, but the parent blocked the bot -> chat removed, message goes to the queue
  await Student.updateOne({ _id: s.id }, { telegramChats: [{ chatId: '555', name: 'x', linkedAt: new Date() }] });
  tg.fail = (method) => method === 'sendMessage';
  await guard.post('/api/gate/exit').send({ studentId: s.id }).expect(200);
  await notify.flush();
  const ex = await Message.findOne({ kind: 'exit' });
  assert.equal(ex.provider, 'manual');
  assert.equal(ex.status, 'pending');
  assert.match(ex.error, /Telegram/);
  assert.equal((await Student.findById(s.id)).telegramChats.length, 0);
});

test('Staff Telegram: principal links and receives alerts (blocked card)', async () => {
  const principal = await as('principal');
  const r = (await principal.get('/api/auth/telegram').expect(200)).body;
  assert.equal(r.allowed, true);
  const code = r.link.match(/start=(s_[A-Za-z0-9_-]+)$/)[1];
  await telegram.handleUpdate(startUpdate(777, `/start ${code}`, 'Principal'));
  assert.equal((await principal.get('/api/auth/telegram').expect(200)).body.linked, true);
  assert.equal((await (await as('guard')).get('/api/auth/telegram').expect(200)).body.allowed, false);

  tg.calls = [];
  const s = await add(await as('admin'));
  await principal.post(`/api/students/${s.id}/block-card`).expect(200);
  await new Promise((r2) => setTimeout(r2, 100));
  const sent = tg.calls.find((c) => c.method === 'sendMessage' && c.body.chat_id === '777');
  assert.ok(sent && /बंद किया गया/.test(sent.body.text) && /was blocked/.test(sent.body.text), 'L256');
});
