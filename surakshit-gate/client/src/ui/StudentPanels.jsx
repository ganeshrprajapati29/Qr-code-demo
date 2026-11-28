import { useCallback, useEffect, useState } from 'react';
import { get, post, del } from '../api.js';
import { t } from '../i18n.jsx';
import { useToast } from './Toast.jsx';
import { date as fmtDate, todayKey } from '../lib/format.js';
import { downloadCardsPdf } from '../lib/cards.js';

// QR card: status, block in one tap, new card with a new ID
export function CardPanel({ student, onChange }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function block() {
    if (!confirm(t('{name} का कार्ड अभी बंद करें? यह कार्ड स्कैन हुआ तो गार्ड की स्क्रीन लाल होगी और एडमिन को अलर्ट जाएगा।', { name: student.name }))) return;
    setBusy(true);
    try {
      const r = await post(`/students/${student.id}/block-card`);
      onChange(r.student);
      toast(t('कार्ड बंद कर दिया गया'));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  }
  async function newCard() {
    if (!confirm(t('नया कार्ड नई ID के साथ बनेगा और पुराना कार्ड हमेशा के लिए बंद हो जाएगा। आगे बढ़ें?'))) return;
    setBusy(true);
    try {
      const r = await post(`/students/${student.id}/new-card`);
      onChange(r.student);
      toast(t('नया कार्ड बना: {id}', { id: r.student.cardNo }));
      await downloadCardsPdf([r.student], `card-${r.student.cardNo}.pdf`);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={`card subtle ${student.cardBlocked ? 'card-blocked' : ''}`} data-testid="card-panel">
      <div className="row between center-v">
        <b>{t('QR कार्ड')}</b>
        {student.cardBlocked
          ? <span className="chip chip-red">{t('बंद')}</span>
          : <span className="chip chip-green">{t('चालू')} · {student.cardNo}</span>}
      </div>
      {student.cardBlocked && (
        <p className="tiny c-red">{t('{date} को बंद किया ({by})। नया कार्ड बनने तक बच्चे के पास कोई चालू कार्ड नहीं है।', { date: fmtDate(student.cardBlockedAt), by: student.cardBlockedBy })}</p>
      )}
      <div className="row gap wrap mt-s">
        {!student.cardBlocked && <button type="button" className="btn btn-outline btn-sm" onClick={() => downloadCardsPdf([student], `card-${student.cardNo}.pdf`)}>{t('⬇ कार्ड PDF')}</button>}
        {!student.cardBlocked && <button type="button" className="btn btn-red btn-sm" onClick={block} disabled={busy} data-testid="block-card">⛔ {t('कार्ड बंद करें')}</button>}
        <button type="button" className={student.cardBlocked ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'} onClick={newCard} disabled={busy} data-testid="new-card">🪪 {t('नया कार्ड बनाएँ (नई ID)')}</button>
      </div>
    </div>
  );
}

// Telegram: invite the parents once, after that messages are automatic and free
export function TelegramPanel({ student }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const load = useCallback(() => get(`/students/${student.id}/telegram`).then(setD).catch(() => setD({ botReady: false })), [student.id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return null;
  if (!d.botReady) return <div className="card subtle tiny muted">{t('Telegram बॉट अभी सेट नहीं है (सर्वर पर TELEGRAM_BOT_TOKEN)।')}</div>;
  async function copy() {
    try {
      await navigator.clipboard.writeText(d.link);
      toast(t('लिंक कॉपी हुआ'));
    } catch {
      toast(d.link);
    }
  }
  async function reset() {
    if (!confirm(t('पुराना लिंक बंद होगा और जुड़े हुए सभी फोन हट जाएँगे। आगे बढ़ें?'))) return;
    await post(`/students/${student.id}/telegram/reset`);
    toast(t('नया लिंक बना'));
    load();
  }
  return (
    <div className="card subtle" data-testid="telegram-panel">
      <div className="row between center-v">
        <b>✈️ Telegram</b>
        {d.chats.length ? <span className="chip chip-green">{t('{n} फोन जुड़े', { n: d.chats.length })}</span> : <span className="chip chip-amber">{t('नहीं जुड़ा')}</span>}
      </div>
      <p className="tiny muted">{d.chats.length ? d.chats.map((c) => c.name || '—').join(', ') : t('माँ-बाप को यह लिंक एक बार भेजें। वे START दबाएँगे तो आने-जाने, न आने और पिकअप के मैसेज अपने आप मुफ्त जाएँगे।')}</p>
      <div className="row gap wrap">
        {d.waUrl && <a className="btn btn-wa btn-sm" href={d.waUrl} target="_blank" rel="noopener noreferrer">{t('WhatsApp पर लिंक भेजें')}</a>}
        <button type="button" className="btn btn-outline btn-sm" onClick={copy}>{t('लिंक कॉपी करें')}</button>
        {d.chats.length > 0 && <button type="button" className="link small" onClick={reset}>{t('सबको हटाएँ / नया लिंक')}</button>}
      </div>
    </div>
  );
}

// leave told in advance: no "बच्चा नहीं आया" message on these days
export function LeavePanel({ student }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [f, setF] = useState({ from: todayKey(), to: todayKey(), reason: '' });
  const load = useCallback(() => get(`/calendar/leaves?studentId=${student.id}`).then((r) => setList(r.leaves)).catch(() => setList([])), [student.id]);
  useEffect(() => { load(); }, [load]);
  async function add(e) {
    e.preventDefault();
    try {
      await post('/calendar/leaves', { studentId: student.id, ...f });
      toast(t('छुट्टी दर्ज हुई'));
      setF({ ...f, reason: '' });
      load();
    } catch (err) {
      toast(err.message, 'err');
    }
  }
  return (
    <div className="card subtle" data-testid="leave-panel">
      <b>🏖 {t('छुट्टी (पहले से बताई गई)')}</b>
      <p className="tiny muted">{t('इन दिनों “बच्चा नहीं आया” मैसेज नहीं जाएगा।')}</p>
      {list?.length > 0 && (
        <ul className="mini-list">
          {list.map((l) => (
            <li key={l.id}><span>{fmtDate(l.from)}{l.to !== l.from ? ` – ${fmtDate(l.to)}` : ''} {l.reason && <small className="muted">· {l.reason}</small>}</span>
              <button type="button" className="link small" onClick={() => del(`/calendar/leaves/${l.id}`).then(load)}>{t('हटाएँ')}</button></li>
          ))}
        </ul>
      )}
      <form className="leave-form" onSubmit={add}>
        <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: e.target.value > f.to ? e.target.value : f.to })} aria-label={t('से')} />
        <input type="date" value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label={t('तक')} />
        <input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder={t('कारण (ज़रूरी नहीं)')} maxLength={120} />
        <button className="btn btn-outline btn-sm">{t('छुट्टी जोड़ें')}</button>
      </form>
    </div>
  );
}
