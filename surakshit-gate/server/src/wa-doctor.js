// WhatsApp / SMS check-up for the server. Run on the VPS:
//   cd /opt/surakshit-gate/app/server && runuser -u sgate -- /opt/surakshit-gate/node/bin/node src/wa-doctor.js [10-digit mobile]
// Prints the settings, the last messages with their errors, and checks every template with apitxt
// (using an invalid number, so nothing is sent). With a mobile number it also sends ONE real test WhatsApp.
const mongoose = require('mongoose');
const config = require('./config');
const Message = require('./models/Message');
const Setting = require('./models/Setting');
const Student = require('./models/Student');
const wa = require('./services/notify/apitxtwa');
const { waTemplates } = require('./services/notify');
const sms = require('./services/sms');
const User = require('./models/User');

const mask = (s) => (s ? `${s.slice(0, 4)}…${s.slice(-4)} (${s.length} chars)` : '(empty)');
const line = (ok, text) => console.log(`${ok === true ? '✅' : ok === false ? '❌' : '⚠️ '} ${text}`);
const problems = [];

(async () => {
  console.log('\n=== Settings (.env) ===');
  console.log(`MESSAGE_PROVIDER   ${config.messages.provider}`);
  console.log(`PUBLIC_URL         ${config.publicUrl}`);
  console.log(`APITXT_AUTHKEY     ${mask(config.sms.key)}`);
  console.log(`APITXT_WA_PROJECT  ${config.apitxtWa.project || '(empty)'}`);
  console.log(`WhatsApp test mode ${config.apitxtWa.testTo ? `ON -> ONLY ${config.apitxtWa.testTo} gets WhatsApp, all other numbers are skipped` : 'off (real parent numbers)'}`);
  if (config.messages.provider === 'demo') problems.push('MESSAGE_PROVIDER=demo: nothing real is sent. Run the installer with APITXT_WA_PROJECT=… (it sets auto).');
  if (!config.sms.key) problems.push('APITXT_AUTHKEY is empty.');
  if (!config.apitxtWa.project) problems.push('APITXT_WA_PROJECT is empty.');
  if (!config.publicUrl.startsWith('https://')) problems.push('PUBLIC_URL is not https: the photo template cannot get the child photo (text-only template is used).');

  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 8000 });
  const s = await Setting.get();
  const tpl = waTemplates(s);
  console.log('\n=== Templates in use (Settings in the app, else .env) ===');
  for (const [k, t] of Object.entries(tpl)) console.log(`${k.padEnd(13)} ${t.name ? `${t.name}${t.lang ? ` [${t.lang}]` : ''}` : k === 'otp' ? '(not set -> OTP goes by SMS only)' : '(not set -> this message goes to the office WhatsApp queue)'}`);

  console.log('\n=== apitxt check (invalid number, nothing is sent) ===');
  if (config.sms.key && config.apitxtWa.project) {
    for (const [k, t] of Object.entries(tpl)) {
      if (!t.name) continue;
      const r = await wa.check(t.name, t.lang);
      if (r.reason === 'network') { line(false, `${k}: cannot reach apitxt (${r.message}) — server internet / firewall`); problems.push('The server cannot reach apitxt.com.'); continue; }
      if (r.ok) line(true, `${k}: template "${t.name}" found and approved`);
      else if (r.reason === 'not_found') { line(false, `${k}: "${t.name}"${t.lang ? ` [${t.lang}]` : ''} not found / not approved — check the exact name and language in apitxt`); problems.push(`Template ${t.name} not found/approved.`); }
      else { line(false, `${k}: ${r.message}`); problems.push(`apitxt answered ${r.message} (key wrong / IP restricted / no plan or balance?)`); }
    }
  }

  console.log('\n=== Header image (templates with a photo header need it) ===');
  const img = wa.defaultImage();
  if (!img) { line(false, 'PUBLIC_URL is not https: no header image'); problems.push('PUBLIC_URL must be https for WhatsApp header images.'); } else {
    try {
      const r = await fetch(img, { signal: AbortSignal.timeout(15000) });
      const type = r.headers.get('content-type') || '';
      if (r.ok && /image\//.test(type)) line(true, `${img} -> ${r.status} ${type}`);
      else { line(false, `${img} -> ${r.status} ${type}`); problems.push('The default header image link does not open: run the installer again (old app version?).'); }
    } catch (e) {
      line('warn', `${img} -> cannot open from this server (${e.cause?.code || e.message}); WhatsApp may still reach it`);
    }
  }

  console.log('\n=== Staff mobiles (WhatsApp alerts + OTP login) ===');
  const staff = await User.find({ active: true, role: { $in: ['admin', 'principal'] } }).select('name username role mobile');
  for (const u of staff) console.log(`${u.role.padEnd(10)} ${u.username.padEnd(14)} ${u.mobile || '(no mobile -> no WhatsApp alerts)'}`);
  if (!staff.some((u) => u.mobile)) problems.push('No admin/principal has a mobile: staff alerts cannot go on WhatsApp. Add one on the Logins page.');

  console.log('\n=== Last 15 parent messages ===');
  const msgs = await Message.find({}).sort({ createdAt: -1 }).limit(15);
  if (!msgs.length) console.log('(none yet — scan a card at the gate)');
  const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  for (const m of msgs) console.log(`${fmt.format(m.createdAt)}  ${m.kind.padEnd(14)} to ${m.to}  via ${String(m.provider).padEnd(8)} ${m.status.padEnd(8)} ${m.error ? `— ${m.error.slice(0, 120)}` : ''}`);
  // only a problem while test mode is still on (old skipped messages from earlier test runs are fine)
  const skipped = config.apitxtWa.testTo ? msgs.filter((m) => m.status === 'skipped' && /test mode/i.test(m.error || '')).length : 0;
  if (skipped) problems.push(`${skipped} of the last messages were SKIPPED by test mode (only ${config.apitxtWa.testTo} receives). Change the child's parent number to the test number, or switch test mode off.`);
  const selfSend = msgs.find((m) => m.kind === 'staff_alert' && /#100\) Invalid parameter/.test(m.error || ''));
  if (selfSend) problems.push(`Staff alert to ${selfSend.to} failed with (#100): this is probably the WhatsApp BUSINESS number itself, which cannot receive. Put a different mobile for that login (Logins page).`);
  if (msgs.some((m) => /image\.link is not a valid URI/.test(m.error || ''))) line('warn', 'Messages with "image.link is not a valid URI" were made BEFORE the header-image fix. New messages carry the image (see the real test below).');
  if (msgs.some((m) => m.provider === 'demo')) problems.push('Some messages went to "demo" (not real): the app was in demo mode when they were made.');

  const tests = config.apitxtWa.testTo ? await Student.countDocuments({ active: true, guardianPhone: { $in: config.apitxtWa.testTo.split(',') } }) : null;
  if (tests === 0) problems.push(`Test mode is ON but NO child has a parent number from ${config.apitxtWa.testTo}: no WhatsApp can go. Edit a child (Students) and set one of these numbers.`);

  const to = (process.argv[2] || '').replace(/\D/g, '').slice(-10);
  if (to) {
    console.log(`\n=== Real test to ${to}: every template + SMS OTP ===`);
    const now = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
    const kid = { name: 'Test Child', className: '5A', guardianName: 'Parent' };
    const cases = [
      ['arrival', 'arrival', { time: now }],
      ['status', 'exit', { name: kid.name, time: now }],
      ['pickupDone', 'pickup_done', { name: kid.name, picker: 'Rakesh (Uncle)', time: now }],
    ];
    for (const [k, kind, data] of cases) {
      if (!tpl[k].name) { line('warn', `${k}: template not set`); continue; }
      const job = wa.build(kind, { student: kid, data, school: s.schoolName, lang: 'en', tpl: { [k]: tpl[k] } });
      try {
        const r = await wa.send({ to, ...job });
        line(true, `${k} ("${job.name}") sent — Meta id ${r.requestId}`);
      } catch (e) {
        line(false, `${k} ("${job.name}"): ${e.message}`);
        problems.push(`Real test ${k} failed: ${e.message}`);
      }
    }
    if (sms.enabled()) {
      try {
        const r = await sms.sendOtp(to, '1234');
        line(true, `SMS OTP 1234 ${r.skipped ? 'SKIPPED (SMS test mode)' : `sent — ${r.requestId}`}`);
      } catch (e) {
        line(false, `SMS OTP: ${e.message}`);
        problems.push(`SMS OTP failed: ${e.message}`);
      }
    } else line(false, 'SMS OTP: APITXT_AUTHKEY not set');
  }

  console.log('\n=== Result ===');
  if (!problems.length) line(true, 'No problem found. Scan a child whose parent number can receive WhatsApp (first scan of the day sends "arrived").');
  else problems.forEach((p) => line(false, p));
  await mongoose.disconnect();
})().catch((e) => { console.error('doctor failed:', e.message); process.exit(1); });
