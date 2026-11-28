import { useEffect, useState } from 'react';
import { get } from '../../api.js';
import { Spinner, Empty } from '../../ui/bits.jsx';
import { t } from '../../i18n.jsx';

// Invite parents to the Telegram bot once; after that all messages are automatic and free
export default function TelegramInvites() {
  const [cls, setCls] = useState('');
  const [classes, setClasses] = useState([]);
  const [d, setD] = useState(null);
  useEffect(() => { get('/students/classes').then((r) => setClasses(r.classes)); }, []);
  useEffect(() => {
    setD(null);
    get(`/students/telegram-invites${cls ? `?class=${cls}` : ''}`).then(setD);
  }, [cls]);
  const linked = d ? d.students.filter((s) => s.linked).length : 0;
  return (
    <div className="page">
      <h1 className="page-title">✈️ {t('Telegram से जोड़ें')}</h1>
      <p className="muted tiny">{t('हर माँ-बाप को उनका लिंक एक बार WhatsApp पर भेजें। वे Telegram में START दबाएँगे — फिर आने-जाने, न आने और पिकअप (फोटो + हाँ/नहीं बटन) के मैसेज अपने आप, मुफ्त जाएँगे।')}</p>
      <div className="chips mb">
        <button className={!cls ? 'chip-btn on' : 'chip-btn'} onClick={() => setCls('')}>{t('सभी')}</button>
        {classes.map((c) => <button key={c.className} className={cls === c.className ? 'chip-btn on' : 'chip-btn'} onClick={() => setCls(c.className)}>{c.className}</button>)}
      </div>
      {!d ? <Spinner /> : !d.botReady ? <Empty title={t('Telegram बॉट अभी सेट नहीं है (सर्वर पर TELEGRAM_BOT_TOKEN)।')} /> : (
        <>
          <p><b className="c-green">{t('{a} / {b} जुड़ चुके', { a: linked, b: d.students.length })}</b> <span className="muted tiny">· @{d.bot}</span></p>
          <div className="bar"><i style={{ width: `${d.students.length ? (linked / d.students.length) * 100 : 0}%` }} /></div>
          <ul className="list">
            {d.students.map((s) => (
              <li key={s.id} className="list-row">
                <div className="grow"><b>{s.name}</b> <span className="muted tiny">· {s.className} · {s.guardianPhone}</span></div>
                {s.linked ? <span className="chip chip-green">✓ {t('जुड़ा')}</span> : <a className="btn btn-wa btn-sm" href={s.waUrl} target="_blank" rel="noopener noreferrer">{t('न्योता भेजें')}</a>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
