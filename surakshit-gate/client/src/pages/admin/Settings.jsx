import { useCallback, useEffect, useState } from 'react';
import { get, post, put, del } from '../../api.js';
import { Spinner, ErrorBox } from '../../ui/bits.jsx';
import { useToast } from '../../ui/Toast.jsx';
import { useAuth } from '../../auth.jsx';
import { dateTime } from '../../lib/format.js';
import { t } from '../../i18n.jsx';

export default function Settings() {
  const toast = useToast();
  const { refresh } = useAuth();
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { get('/admin/settings').then((r) => setS(r.settings)); }, []);
  if (!s) return <Spinner />;
  const set = (k) => (e) => setS({ ...s, [k]: e.target.value });
  async function save(e) {
    e.preventDefault();
    setError('');
    try {
      const r = await put('/admin/settings', {
        schoolName: s.schoolName, officePhone: s.officePhone, otpTtlMin: Number(s.otpTtlMin), parentTimeoutMin: Number(s.parentTimeoutMin),
        pickupPhotoRetentionDays: Number(s.pickupPhotoRetentionDays), backupHour: Number(s.backupHour),
        dismissalTime: s.dismissalTime, repeatGraceMin: Number(s.repeatGraceMin),
        absentAlertTime: s.absentAlertTime, absentAlertEnabled: s.absentAlertEnabled,
        leftInsideAfterMin: Number(s.leftInsideAfterMin), leftInsideEnabled: s.leftInsideEnabled, weeklyOff: s.weeklyOff,
      });
      setS(r.settings);
      refresh();
      toast(t('सेटिंग सेव हुई'));
    } catch (err) {
      setError(err.message);
    }
  }
  return (
    <div className="page">
      <h1 className="page-title">{t('सेटिंग')}</h1>
      <form className="card form" onSubmit={save}>
        <label className="field"><span>{t('स्कूल का नाम')}</span><input value={s.schoolName} onChange={set('schoolName')} /></label>
        <label className="field"><span>{t('स्कूल ऑफिस का फोन (पिकअप बैकअप के लिए)')}</span><input value={s.officePhone} onChange={set('officePhone')} inputMode="tel" /></label>
        <div className="row-2">
          <label className="field"><span>{t('OTP कितने मिनट चले (5–10)')}</span><input type="number" min="5" max="10" value={s.otpTtlMin} onChange={set('otpTtlMin')} /></label>
          <label className="field"><span>{t('माँ-बाप जवाब न दें तो कितने मिनट बाद ऑफिस बैकअप')}</span><input type="number" min="2" max="10" value={s.parentTimeoutMin} onChange={set('parentTimeoutMin')} /></label>
        </div>
        <div className="row-2">
          <label className="field"><span>{t('लेने वालों की फोटो कितने दिन बाद मिटे')}</span><input type="number" min="1" max="365" value={s.pickupPhotoRetentionDays} onChange={set('pickupPhotoRetentionDays')} /></label>
          <label className="field"><span>{t('रोज़ का बैकअप (घंटा, 0–23)')}</span><input type="number" min="0" max="23" value={s.backupHour} onChange={set('backupHour')} /></label>
        </div>
        <div className="row-2">
          <label className="field"><span>{t('छुट्टी का समय (इससे पहले दोबारा स्कैन = अलर्ट)')}</span><input type="time" value={s.dismissalTime} onChange={set('dismissalTime')} /></label>
          <label className="field"><span>{t('गलती से दोबारा स्कैन की छूट (मिनट)')}</span><input type="number" min="0" max="30" value={s.repeatGraceMin} onChange={set('repeatGraceMin')} /></label>
        </div>
        <h3 className="sub-title">🔔 {t('सुरक्षा अलर्ट')}</h3>
        <div className="row-2">
          <label className="field"><span>{t('“बच्चा नहीं आया” — इस समय तक स्कैन न हो तो माँ-बाप को मैसेज')}</span><input type="time" value={s.absentAlertTime} onChange={set('absentAlertTime')} /></label>
          <label className="field"><span>{t('“अंदर रह गया” — छुट्टी के कितने मिनट बाद प्रिंसिपल को लिस्ट')}</span><input type="number" min="5" max="240" value={s.leftInsideAfterMin} onChange={set('leftInsideAfterMin')} /></label>
        </div>
        <div className="row gap wrap">
          <label className="check"><input type="checkbox" checked={s.absentAlertEnabled} onChange={(e) => setS({ ...s, absentAlertEnabled: e.target.checked })} /> {t('“बच्चा नहीं आया” चालू')}</label>
          <label className="check"><input type="checkbox" checked={s.leftInsideEnabled} onChange={(e) => setS({ ...s, leftInsideEnabled: e.target.checked })} /> {t('“अंदर रह गया” चालू')}</label>
        </div>
        <div className="field">
          <span>{t('हर हफ़्ते की छुट्टी (इन दिनों अलर्ट नहीं)')}</span>
          <div className="chips">
            {WEEKDAYS.map((d, i) => (
              <button type="button" key={d} className={s.weeklyOff.includes(i) ? 'chip-btn on' : 'chip-btn'} onClick={() => setS({ ...s, weeklyOff: s.weeklyOff.includes(i) ? s.weeklyOff.filter((x) => x !== i) : [...s.weeklyOff, i] })}>{t(d)}</button>
            ))}
          </div>
        </div>
        <p className="tiny muted">{t('मैसेज का तरीका:')} <b>{s.messageProvider === 'demo' ? t('डेमो (असली मैसेज नहीं जाते)') : t('Telegram (जुड़े माँ-बाप) + बाकी के लिए ऑफिस से WhatsApp')}</b> · {t('सत्र')}: {s.sessionName}</p>
        <ErrorBox error={error} />
        <button className="btn btn-primary">{t('सेव करें')}</button>
      </form>
      <WaApitxtCard wa={s.waApitxt} onSaved={(settings) => setS(settings)} />
      <SmsCard sms={s.sms} />
      <TwilioCard tw={s.twilio} />
      <TelegramStatus tg={s.telegram} />
      <Holidays />
      <RunNow />
      <NewSession current={s.sessionName} />
      <Backups lastBackupAt={s.lastBackupAt} />
      <AuditLog />
    </div>
  );
}

const WEEKDAYS = [ // i18n-keys
 'रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];

const WA_TEMPLATES = [
  ['arrivalPhoto', 'आना (बच्चे की फोटो के साथ)', 'Hello {{1}}, Your child {{2}} has arrived at school. Arrival Time: {{3}} School: {{4}}', true], // i18n-keys
  ['arrival', 'आना (बिना फोटो)', 'Hello {{1}}, Your child {{2}} … at {{3}}. School: {{4}}'], // i18n-keys
  ['status', 'स्टेटस (निकलना, नहीं आया, पिकअप माँग + OTP, अलर्ट)', 'Hello {{1}} … {{2}}. Status: {{3}} Date: {{4}} Time: {{5}} School: {{6}}'], // i18n-keys
  ['pickupDone', 'पिकअप पूरा', 'Hello {{1}}, Pickup verification successful. Student: {{2}} … person: {{3}} Date: {{4}} Time: {{5}} School: {{6}}'], // i18n-keys
];

function WaApitxtCard({ wa, onSaved }) {
  const toast = useToast();
  const [tpl, setTpl] = useState(wa?.templates || {});
  const [to, setTo] = useState((wa?.testTo || '').split(',')[0]);
  const [busy, setBusy] = useState('');
  const [checked, setChecked] = useState(null);
  if (!wa) return null;
  const set = (k, f) => (e) => setTpl({ ...tpl, [k]: { ...tpl[k], [f]: f === 'name' ? e.target.value.toLowerCase().replace(/\s+/g, '_') : e.target.value } });
  async function save(e) {
    e.preventDefault();
    setBusy('save');
    try {
      const r = await put('/admin/settings', { waTemplates: tpl });
      onSaved(r.settings);
      toast(t('सेव हुआ'));
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      setBusy('');
    }
  }
  async function check() {
    setBusy('check');
    try {
      setChecked((await get('/admin/wa/check')).templates);
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      setBusy('');
    }
  }
  async function test(k) {
    setBusy(k);
    try {
      const r = await post('/admin/wa/test', { template: k, to });
      toast(t('टेस्ट WhatsApp भेजा: {to}{photo}', { to: r.to, photo: r.withPhoto ? ' + 📷' : '' }));
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      setBusy('');
    }
  }
  return (
    <section className="card mt" data-testid="wa-apitxt-card">
      <div className="row between center-v"><b>🟢 {t('WhatsApp टेम्पलेट (apitxt)')}</b>{wa.enabled ? <span className="chip chip-green">{t('चालू')}</span> : <span className="chip chip-grey">{t('सेट नहीं')}</span>}</div>
      {!wa.enabled ? <p className="tiny muted">{t('सर्वर पर APITXT_AUTHKEY और APITXT_WA_PROJECT (PROJ_…) डालें।')}</p> : (
        <form className="form" onSubmit={save}>
          <p className="tiny muted">{t('प्रोजेक्ट')}: <span className="mono">{wa.project}</span> · {t('भेजे गए')}: {wa.sent}{wa.testTo && <> · <b className="c-red">{t('टेस्ट मोड: सारे मैसेज {to} पर', { to: wa.testTo })}</b></>}</p>
          <p className="tiny muted">{t('apitxt → WhatsApp → Templates में जो नाम है वही लिखें (Meta से APPROVED होना ज़रूरी)। जब तक मंज़ूर नहीं, मैसेज Telegram / ऑफिस की WhatsApp कतार में जाते हैं — कोई मैसेज छूटता नहीं।')}</p>
          {!wa.photos && <p className="tiny c-red">{t('फोटो सिर्फ HTTPS लिंक पर जाती है — अभी सिर्फ टेक्स्ट जाएगा।')}</p>}
          {wa.lastError && <p className="alert alert-red tiny">{t('आख़िरी दिक्कत:')} {wa.lastError}</p>}
          {WA_TEMPLATES.map(([k, label, body, photo]) => (
            <div key={k} className="wa-tpl">
              <b className="small">{t(label)}</b>
              <span className="tiny muted mono">{body}{photo && ' + 📷'}</span>
              {checked?.[k] && (checked[k].ok
                ? <span className="tiny c-green" data-testid={`wa-ok-${k}`}>✅ {t('मंज़ूर — WhatsApp जाएगा')}</span>
                : <span className="tiny c-red">❌ {checked[k].reason === 'empty' ? t('नाम नहीं भरा — यह मैसेज Telegram / ऑफिस कतार में जाएगा') : checked[k].reason === 'not_found' ? t('यह नाम/भाषा apitxt में नहीं मिला या अभी मंज़ूर नहीं') : checked[k].message}</span>)}
              <div className="row gap center-v">
                <input value={tpl[k]?.name || ''} onChange={set(k, 'name')} placeholder={t('टेम्पलेट का नाम')} aria-label={t('टेम्पलेट का नाम')} autoCapitalize="none" className="grow" />
                <input className="lang" value={tpl[k]?.lang || ''} onChange={set(k, 'lang')} placeholder="en_US" aria-label={t('भाषा कोड')} />
                <button type="button" className="btn btn-outline btn-sm" disabled={!!busy || !tpl[k]?.name || to.length !== 10} onClick={() => test(k)}>{busy === k ? '…' : t('टेस्ट')}</button>
              </div>
            </div>
          ))}
          <div className="row gap center-v">
            <span className="tiny muted">{t('टेस्ट नंबर')}</span>
            <input value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, '').slice(0, 10))} inputMode="numeric" placeholder={t('10 अंक')} style={{ maxWidth: 140 }} />
          </div>
          <div className="row gap">
            <button className="btn btn-primary grow" disabled={busy === 'save'}>{t('टेम्पलेट सेव करें')}</button>
            <button type="button" className="btn btn-outline" disabled={!!busy} onClick={check}>{busy === 'check' ? '…' : t('टेम्पलेट जाँचें')}</button>
          </div>
        </form>
      )}
    </section>
  );
}

function SmsCard({ sms }) {
  const toast = useToast();
  const [to, setTo] = useState(sms?.testTo || '');
  const [busy, setBusy] = useState(false);
  if (!sms) return null;
  async function sendTest(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await post('/admin/sms/test', { to });
      toast(t('टेस्ट OTP SMS भेजा: {to}', { to: r.to }));
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      setBusy(false);
    }
  }
  const dltKinds = Object.entries(sms.dlt || {}).filter(([, v]) => v).map(([k]) => k);
  return (
    <section className="card mt" data-testid="sms-card">
      <div className="row between center-v"><b>📩 {t('SMS OTP (apitxt)')}</b>{sms.enabled ? <span className="chip chip-green">{t('चालू')}</span> : <span className="chip chip-grey">{t('सेट नहीं')}</span>}</div>
      {sms.enabled ? (
        <>
          <p className="tiny muted">{t('पिकअप OTP, स्टाफ का OTP लॉगिन / पासवर्ड भूलना और माँ-बाप के नंबर की जाँच — सब SMS OTP से।')}</p>
          {sms.testTo && <p className="tiny"><b className="c-red">{t('टेस्ट मोड: SMS सिर्फ {to} पर', { to: sms.testTo })}</b></p>}
          <p className="tiny muted">{t('भेजे गए SMS (सर्वर चालू होने से)')}: {sms.sent}{dltKinds.length ? ` · DLT: ${dltKinds.join(', ')}` : ''}</p>
          {sms.lastError && <p className="alert alert-red tiny">{t('आख़िरी दिक्कत:')} {sms.lastError}</p>}
          <form className="row gap center-v" onSubmit={sendTest}>
            <input value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, '').slice(0, 10))} inputMode="numeric" placeholder={t('10 अंक')} aria-label={t('मोबाइल नंबर')} style={{ maxWidth: 160 }} />
            <button className="btn btn-outline btn-sm" disabled={busy || to.length !== 10}>{t('टेस्ट OTP भेजें')}</button>
          </form>
        </>
      ) : <p className="tiny muted">{t('सर्वर पर APITXT_AUTHKEY डालें।')}</p>}
    </section>
  );
}

function TwilioCard({ tw }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!tw) return null;
  async function sendTest() {
    setBusy(true);
    try {
      const kids = (await get('/students')).students;
      const withPhoto = kids.find((k) => k.photoUrl && !/\.svg/.test(k.photoUrl)) || kids[0];
      const r = await post('/admin/twilio/test', { studentId: withPhoto?.id });
      toast(t('टेस्ट WhatsApp भेजा: {to}{photo}', { to: r.to.replace('whatsapp:', ''), photo: r.withPhoto ? ' + 📷' : '' }));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card mt" data-testid="twilio-card">
      <div className="row between center-v"><b>🟢 {t('WhatsApp (Twilio)')}</b>{tw.enabled ? <span className="chip chip-green">{t('चालू')}</span> : <span className="chip chip-grey">{t('सेट नहीं')}</span>}</div>
      {tw.enabled ? (
        <>
          <p className="tiny muted">{t('भेजने वाला')}: {tw.from.replace('whatsapp:', '')}{tw.testTo && <> · <b className="c-red">{t('टेस्ट मोड: सारे मैसेज {to} पर', { to: tw.testTo.replace('whatsapp:', '') })}</b></>}</p>
          {!tw.photos && <p className="tiny c-red">{t('फोटो सिर्फ HTTPS लिंक पर जाती है — अभी सिर्फ टेक्स्ट जाएगा।')}</p>}
          {tw.lastError && <p className="alert alert-red tiny">{t('आख़िरी दिक्कत:')} {tw.lastError}{/Trial account/i.test(tw.lastError) && <><br />{t('Twilio Trial अकाउंट पर WhatsApp सिर्फ टेम्पलेट से जाता है और टेम्पलेट Trial पर नहीं बनते — Twilio अकाउंट Upgrade करें। तब तक मैसेज ऑफिस की WhatsApp कतार में जाते हैं।')}</>}</p>}
          <button className="btn btn-outline btn-sm" onClick={sendTest} disabled={busy}>{t('टेस्ट WhatsApp भेजें (फोटो के साथ)')}</button>
        </>
      ) : <p className="tiny muted">{t('सर्वर पर TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM डालें।')}</p>}
    </section>
  );
}

function TelegramStatus({ tg }) {
  if (!tg) return null;
  return (
    <section className="card mt">
      <div className="row between center-v"><b>✈️ {t('Telegram बॉट')}</b>
        {tg.enabled ? <span className={`chip ${tg.lastError ? 'chip-amber' : 'chip-green'}`}>{tg.lastError ? t('दिक्कत') : t('चालू')}</span> : <span className="chip chip-grey">{t('सेट नहीं')}</span>}</div>
      {tg.enabled ? (
        <p className="tiny muted">@{tg.username || '…'}{tg.lastError && <span className="c-red"> · {tg.lastError}</span>}</p>
      ) : (
        <p className="tiny muted">{t('सर्वर पर TELEGRAM_BOT_TOKEN डालें (BotFather से) और सर्विस रीस्टार्ट करें।')}</p>
      )}
    </section>
  );
}

function Holidays() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [f, setF] = useState({ date: '', name: '' });
  const load = useCallback(() => get('/calendar/holidays').then((r) => setList(r.holidays)), []);
  useEffect(() => { load(); }, [load]);
  async function add(e) {
    e.preventDefault();
    try {
      await post('/calendar/holidays', f);
      setF({ date: '', name: '' });
      toast(t('छुट्टी जुड़ गई'));
      load();
    } catch (err) {
      toast(err.message, 'err');
    }
  }
  return (
    <section className="card mt" data-testid="holidays">
      <b>📅 {t('स्कूल की छुट्टियाँ')}</b>
      <p className="tiny muted">{t('इन दिनों “बच्चा नहीं आया” और “अंदर रह गया” अलर्ट नहीं जाएँगे।')}</p>
      {list?.length > 0 && <ul className="mini-list">{list.map((h) => <li key={h.id}><span>{dateTime(`${h.date}T06:00:00Z`).split(',')[0]} · {h.name}</span><button className="link small" onClick={() => del(`/calendar/holidays/${h.id}`).then(load)}>{t('हटाएँ')}</button></li>)}</ul>}
      <form className="leave-form" onSubmit={add}>
        <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} aria-label={t('तारीख')} required />
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={t('जैसे: दिवाली')} maxLength={80} required />
        <button className="btn btn-outline btn-sm">{t('छुट्टी जोड़ें')}</button>
      </form>
    </section>
  );
}

const REASON = { // i18n-keys
  HOLIDAY: 'आज स्कूल की छुट्टी है', WEEKLY_OFF: 'आज हफ़्ते की छुट्टी है', ALREADY_DONE: 'आज यह पहले ही चल चुका है', NOT_YET: 'अभी समय नहीं हुआ' };

function RunNow() {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  async function run(job) {
    setBusy(job);
    try {
      const r = await post(`/admin/jobs/${job}`);
      if (!r.ran) toast(t(REASON[r.reason] || r.reason), 'err');
      else if (job === 'absent') toast(t('{n} बच्चों के माँ-बाप को “नहीं आया” मैसेज भेजा', { n: r.messaged }));
      else toast(r.count ? t('{n} बच्चे अंदर रह गए — प्रिंसिपल को अलर्ट गया', { n: r.count }) : t('कोई बच्चा अंदर नहीं रहा ✓'));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  }
  return (
    <section className="card mt">
      <b>▶ {t('अभी जाँच चलाएँ (डेमो/टेस्ट)')}</b>
      <p className="tiny muted">{t('ये जाँच तय समय पर अपने आप चलती हैं। “बच्चा नहीं आया” दिन में एक ही बार जाता है।')}</p>
      <div className="row gap wrap">
        <button className="btn btn-outline btn-sm" disabled={Boolean(busy)} onClick={() => run('absent')}>{t('“बच्चा नहीं आया” अभी भेजें')}</button>
        <button className="btn btn-outline btn-sm" disabled={Boolean(busy)} onClick={() => run('left-inside')}>{t('“अंदर रह गया” अभी जाँचें')}</button>
      </div>
    </section>
  );
}

function NewSession({ current }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [classes, setClasses] = useState([]);
  const [rows, setRows] = useState({});
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (open) get('/students/classes').then((r) => { setClasses(r.classes); setRows(Object.fromEntries(r.classes.map((c) => [c.className, { to: '', remove: false }]))); });
  }, [open]);
  async function run() {
    setError('');
    const moves = Object.entries(rows).filter(([, v]) => v.to && !v.remove).map(([from, v]) => ({ from, to: v.to }));
    const removeClasses = Object.entries(rows).filter(([, v]) => v.remove).map(([k]) => k);
    if (!confirm(t('नया सत्र “{name}”: {moves} क्लास आगे बढ़ेंगी, {remove} क्लास के बच्चे हटेंगे। पहले अपने आप बैकअप बनेगा। आगे बढ़ें?', { name, moves: moves.length, remove: removeClasses.length }))) return;
    try {
      const r = await post('/admin/new-session', { sessionName: name, moves, removeClasses });
      toast(t('सत्र {name}: {moved} बच्चे आगे बढ़े, {removed} हटे', { name: r.sessionName, moved: r.moved, removed: r.removed }));
      setOpen(false);
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <section className="card mt">
      <div className="row between center-v"><b>{t('नया सत्र शुरू करें')}</b><span className="muted tiny">{t('अभी')}: {current}</span></div>
      {!open ? <button className="btn btn-outline btn-sm mt-s" onClick={() => setOpen(true)}>{t('शुरू करें')}</button> : (
        <div className="form mt-s">
          <label className="field"><span>{t('नए सत्र का नाम')}</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('जैसे 2027-28')} /></label>
          <p className="tiny muted">{t('हर क्लास के आगे नई क्लास लिखें (जैसे 5A → 6A), या पास-आउट क्लास को “हटाएँ” चुनें। खाली छोड़ी क्लास वैसी ही रहेगी।')}</p>
          {classes.map((c) => (
            <div key={c.className} className="row gap center-v session-row">
              <b className="w-cls">{c.className}</b><span className="muted tiny">({c.count})</span><span>→</span>
              <input value={rows[c.className]?.to || ''} disabled={rows[c.className]?.remove} onChange={(e) => setRows({ ...rows, [c.className]: { ...rows[c.className], to: e.target.value } })} placeholder={t('नई क्लास')} />
              <label className="tiny row center-v"><input type="checkbox" checked={rows[c.className]?.remove || false} onChange={(e) => setRows({ ...rows, [c.className]: { to: '', remove: e.target.checked } })} /> {t('हटाएँ')}</label>
            </div>
          ))}
          <ErrorBox error={error} />
          <button className="btn btn-primary" onClick={run} disabled={name.length < 4}>{t('नया सत्र लागू करें')}</button>
        </div>
      )}
    </section>
  );
}

function Backups({ lastBackupAt }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => get('/admin/backups').then((r) => setList(r.backups)), []);
  useEffect(() => { load(); }, [load]);
  async function create() {
    setBusy(true);
    try {
      await post('/admin/backups');
      toast(t('बैकअप बन गया'));
      load();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  }
  async function restore(name) {
    const typed = prompt(t('“{name}” से पूरा डेटा वापस लाने के लिए RESTORE लिखें।\nअभी का डेटा पहले अपने आप बैकअप में सेव होगा।', { name }));
    if (typed !== 'RESTORE') return;
    setBusy(true);
    try {
      const r = await post('/admin/backups/restore', { name, confirm: 'RESTORE' });
      toast(t('डेटा वापस आ गया ({n} बच्चे)', { n: r.counts.students }));
      setTimeout(() => location.reload(), 1200);
    } catch (e) {
      toast(e.message, 'err');
      setBusy(false);
    }
  }
  const kb = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
  return (
    <section className="card mt">
      <div className="row between center-v"><b>{t('बैकअप')}</b><button className="btn btn-outline btn-sm" onClick={create} disabled={busy}>{t('अभी बैकअप लें')}</button></div>
      <p className="tiny muted">{t('रोज़ अपने आप बैकअप बनता है (पिछले 14 रखे जाते हैं)। आख़िरी अपने-आप बैकअप:')} {lastBackupAt ? dateTime(lastBackupAt) : t('अभी नहीं')}</p>
      {!list ? <Spinner /> : (
        <ul className="mini-list">
          {list.map((b) => (
            <li key={b.name}>
              <span>{dateTime(b.createdAt)} <small className="muted">· {b.name.split('_').slice(2).join(' ') || 'auto'} · {t('{n} बच्चे', { n: b.counts.students ?? 0 })} · {kb(b.bytes)}</small></span>
              <button className="link" onClick={() => restore(b.name)} disabled={busy}>{t('वापस लाएँ')}</button>
            </li>
          ))}
          {list.length === 0 && <li className="muted">{t('अभी कोई बैकअप नहीं')}</li>}
        </ul>
      )}
    </section>
  );
}

function AuditLog() {
  const [rows, setRows] = useState(null);
  return (
    <section className="card mt">
      <div className="row between center-v"><b>{t('बदलाव का रिकॉर्ड')}</b>{!rows && <button className="btn btn-outline btn-sm" onClick={() => get('/admin/audit').then((r) => setRows(r.audit))}>{t('देखें')}</button>}</div>
      {rows && <ul className="mini-list">{rows.map((a, i) => <li key={i}><span>{a.action} <small className="muted">{a.detail}</small></span><small className="muted">{a.user} · {dateTime(a.at)}</small></li>)}</ul>}
    </section>
  );
}
