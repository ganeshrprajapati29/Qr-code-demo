// Twilio WhatsApp: text + photo on gate scan, test-number override, signed photo link, status webhook
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const { ctx, start, stop, reset, as, JPEG, request } = require('./helpers');
const config = require('../src/config');
const { notify } = require('../src/services/notify');
const twilio = require('../src/services/notify/twilio');
const Message = require('../src/models/Message');
const Student = require('../src/models/Student');

const tw = { calls: [], fail: null, server: null, templateOnly: false, contents: [] };
before(async () => {
  await start();
  await new Promise((resolve) => {
    tw.server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        if (req.url === '/v1/Content') { // Content API: create template
          const body = JSON.parse(raw);
          tw.contents.push(body);
          res.setHeader('content-type', 'application/json');
          res.statusCode = 201;
          return res.end(JSON.stringify({ sid: `HX${tw.contents.length}`, friendly_name: body.friendly_name }));
        }
        const p = new URLSearchParams(raw);
        const call = { url: req.url, auth: req.headers.authorization, From: p.get('From'), To: p.get('To'), Body: p.get('Body'), MediaUrl: p.getAll('MediaUrl'), StatusCallback: p.get('StatusCallback'), ContentSid: p.get('ContentSid'), ContentVariables: p.get('ContentVariables') };
        tw.calls.push(call);
        res.setHeader('content-type', 'application/json');
        if (tw.fail) { res.statusCode = 400; return res.end(JSON.stringify(tw.fail)); }
        if (tw.templateOnly && !call.ContentSid) { res.statusCode = 400; return res.end(JSON.stringify({ code: 21654, message: 'ContentSid Required' })); }
        res.statusCode = 201;
        res.end(JSON.stringify({ sid: 'SM' + tw.calls.length, status: 'queued', to: call.To }));
      });
    });
    tw.server.listen(0, '127.0.0.1', resolve);
  });
  Object.assign(config.twilio, { sid: 'ACtest', token: 'secret-token', from: 'whatsapp:+17372508034', testTo: 'whatsapp:+919050735382', apiBase: `http://127.0.0.1:${tw.server.address().port}`, contentBase: `http://127.0.0.1:${tw.server.address().port}` });
});
after(async () => {
  Object.assign(config.twilio, { sid: '', token: '', from: '', testTo: '' });
  config.messages.provider = 'demo';
  config.publicUrl = 'https://gate.example.test';
  tw.server.close();
  await stop();
});
beforeEach(async () => {
  await reset();
  tw.calls = [];
  tw.fail = null;
  tw.templateOnly = false;
  tw.contents = [];
  Object.assign(twilio.state, { needsTemplate: false, contentText: '', contentMedia: {} });
  config.messages.provider = 'auto';
  config.publicUrl = 'https://gate.example.test';
});

// the tester's own child: parent number = the Twilio test number
const add = async (admin, over = {}) => (await admin.post('/api/students').send({ name: 'आरव', className: '5A', guardianPhone: '9050735382', photo: JPEG, ...over }).expect(201)).body.student;

test('gate scan -> Twilio WhatsApp with the child photo, to the test number', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  assert.equal(tw.calls.length, 1, 'sent automatically on scan');
  const c = tw.calls[0];
  assert.equal(c.url, '/2010-04-01/Accounts/ACtest/Messages.json');
  assert.equal(c.auth, 'Basic ' + Buffer.from('ACtest:secret-token').toString('base64'));
  assert.equal(c.From, 'whatsapp:+17372508034');
  assert.equal(c.To, 'whatsapp:+919050735382', 'test number overrides the parent number');
  assert.match(c.Body, /आरव \(क्लास 5A\) .* पर स्कूल पहुँच गए हैं/);
  assert.equal(c.MediaUrl.length, 1);
  assert.ok(c.MediaUrl[0].startsWith('https://gate.example.test/api/public/m/students/'));
  assert.equal(c.StatusCallback, 'https://gate.example.test/api/webhooks/twilio');
  const m = await Message.findOne({ kind: 'arrival' });
  assert.equal(m.provider, 'twilio');
  assert.equal(m.status, 'sent');
  assert.equal(m.providerId, 'SM1');
  assert.equal(m.to, '9050735382');
  assert.equal(m.sentTo, 'whatsapp:+919050735382');

  // the signed link really serves the photo (that is what Twilio downloads) ...
  const path = c.MediaUrl[0].replace('https://gate.example.test', '');
  const img = await request(ctx.app).get(path).expect(200);
  assert.equal(img.headers['content-type'], 'image/jpeg');
  // ... but a changed or expired link does not
  await request(ctx.app).get(path.replace(/\/(\d{9,11})\/[^/]+\//, '/$1/AAAA/')).expect(403);
  await request(ctx.app).get(path.replace(/\/\d{9,11}\//, '/1000000000/')).expect(403);
  await request(ctx.app).get('/api/public/m/students/9999999999/x/..%2F..%2Fetc%2Fpasswd').expect((r) => assert.ok([403, 404].includes(r.status)));
});

test('test mode: other children are skipped (no spam to the test number), e.g. 9 am absent alert', async () => {
  const admin = await as('admin');
  await add(admin);
  await add(admin, { name: 'दूसरा', guardianPhone: '9876500001' });
  await add(admin, { name: 'तीसरा', guardianPhone: '9876500002' });
  await require('../src/models/Setting').updateOne({ _id: 'main' }, { weeklyOff: [] }, { upsert: true });
  await admin.post('/api/admin/jobs/absent').expect(200);
  await notify.flush();
  assert.equal(tw.calls.length, 1, 'only the test child');
  assert.equal(await Message.countDocuments({ kind: 'absent', status: 'skipped' }), 2);
  const sk = await Message.findOne({ status: 'skipped' });
  assert.match(sk.error, /test mode/);
  assert.equal((await Student.findOne({ guardianPhone: '9876500001' })).phoneStatus, 'unknown', 'skipping is not a failure');
});

test('pickup: OTP + link go on WhatsApp with the photo of the person who came', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await guard.post('/api/pickups').send({ studentId: s.id, pickerName: 'राकेश', relation: 'चाचा', photo: JPEG }).expect(201);
  await notify.flush();
  const c = tw.calls.find((x) => /लेने आए हैं/.test(x.Body));
  assert.ok(c, 'pickup request sent');
  assert.match(c.Body, /OTP: \d{4}/);
  assert.match(c.Body, /https:\/\/gate\.example\.test\/p\/[A-Za-z0-9_-]+/);
  assert.ok(c.MediaUrl[0].includes('/api/public/m/pickups/'), 'picker photo attached');
});

test('template-only sender (error 21654): templates are created once and used, text + photo', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  tw.templateOnly = true;
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  const sent = tw.calls.filter((c) => c.ContentSid);
  assert.equal(sent.length, 1);
  assert.equal(tw.contents.length, 1);
  assert.deepEqual(tw.contents[0].types['twilio/media'].media, ['https://gate.example.test/api/public/m/{{2}}']);
  const vars = JSON.parse(sent[0].ContentVariables);
  assert.match(vars['1'], /पहुँच गए/);
  assert.match(vars['2'], /^students\/\d+\/[^/]+\/.+\.jpg$/);
  // the photo link built from the template really works
  await request(ctx.app).get('/api/public/m/' + vars['2']).expect(200).expect('content-type', /image\/jpeg/);
  assert.equal((await Message.findOne({ kind: 'arrival' })).status, 'sent');

  // exit (photo again): the same photo template is reused, nothing new is created
  await guard.post('/api/gate/exit').send({ studentId: s.id }).expect(200);
  await notify.flush();
  assert.equal(tw.contents.length, 1);
  assert.equal(tw.calls.at(-1).ContentSid, 'HX1');
  // a message without photo: text template, created once
  await admin.post('/api/admin/twilio/test').send({}).expect(200);
  assert.equal(tw.contents.length, 2);
  assert.ok(tw.contents[1].types['twilio/text']);
  const last = tw.calls.at(-1);
  assert.equal(last.ContentSid, 'HX2');
  assert.equal(last.Body, null);
});

test('no public HTTPS: text only; SVG photos are not attached', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  config.publicUrl = 'http://localhost:5070';
  const s = await add(admin);
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  assert.deepEqual(tw.calls[0].MediaUrl, []);
  assert.equal(tw.calls[0].StatusCallback, null);
});

test('Twilio status webhook: signature required; delivered/read/failed update the message', async () => {
  const m = await Message.create({ to: '9876543210', kind: 'arrival', text: 'x', provider: 'twilio', providerId: 'SM77', status: 'sent' });
  const url = 'https://gate.example.test/api/webhooks/twilio';
  const post = (params, sigOk = true) => {
    const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
    const sig = crypto.createHmac('sha1', 'secret-token').update(data).digest('base64');
    return request(ctx.app).post('/api/webhooks/twilio').type('form').set('x-twilio-signature', sigOk ? sig : 'bad').send(params);
  };
  await post({ MessageSid: 'SM77', MessageStatus: 'delivered' }, false).expect(403);
  await post({ MessageSid: 'SM77', MessageStatus: 'delivered' }).expect(200);
  assert.equal((await Message.findById(m._id)).status, 'delivered');
  await post({ MessageSid: 'SM77', MessageStatus: 'read' }).expect(200);
  assert.equal((await Message.findById(m._id)).status, 'read');
  const m2 = await Message.create({ to: '9876543210', kind: 'arrival', text: 'x', provider: 'twilio', providerId: 'SM78', status: 'sent' });
  await post({ MessageSid: 'SM78', MessageStatus: 'undelivered', ErrorCode: '63016' }).expect(200);
  const f = await Message.findById(m2._id);
  assert.equal(f.status, 'failed');
  assert.match(f.error, /24-hour/);
});

test('Twilio error: message goes to the office queue (never lost); admin test button', async () => {
  const admin = await as('admin');
  const guard = await as('guard');
  const s = await add(admin);
  tw.fail = { code: 20003, message: 'Authenticate' };
  await guard.post('/api/gate/scan').send({ code: s.qr }).expect(200);
  await notify.flush();
  const m = await Message.findOne({ kind: 'arrival' });
  assert.equal(m.provider, 'manual');
  assert.equal(m.status, 'pending');
  assert.match(m.error, /Twilio 20003/);

  tw.fail = null;
  const r = (await admin.post('/api/admin/twilio/test').send({ studentId: s.id }).expect(200)).body;
  assert.equal(tw.calls.at(-1).To, 'whatsapp:+919050735382');
  assert.equal(r.to, 'whatsapp:+919050735382');
  assert.equal(r.withPhoto, true);
  await (await as('guard')).post('/api/admin/twilio/test').send({}).expect(403);
  const st = (await admin.get('/api/admin/settings').expect(200)).body.settings.twilio;
  assert.deepEqual(st, { enabled: true, from: 'whatsapp:+17372508034', testTo: 'whatsapp:+919050735382', photos: true, lastError: '' });
  assert.equal(twilio.waAddress('9876543210'), 'whatsapp:+919876543210');
  assert.ok(await Student.exists({ _id: s.id }));
});
