import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, post } from '../../api.js';
import { Spinner, Empty } from '../../ui/bits.jsx';
import { useToast } from '../../ui/Toast.jsx';
import { time } from '../../lib/format.js';
import { t } from '../../i18n.jsx';

const KIND = { pickup_request: '⚠ पिकअप', alert: 'अलर्ट', absent: 'नहीं आया', pickup_done: 'सौंपा', exit: 'निकला', arrival: 'आया' }; // i18n-keys

// Office sends messages by hand on WhatsApp (no WhatsApp API). Guard never sees these (pickup texts carry the OTP).
export default function WhatsAppQueue() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const load = useCallback(() => get('/admin/messages/manual').then((r) => setList(r.messages)).catch(() => setList([])), []);
  useEffect(() => {
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [load]);

  async function send(m) {
    window.open(m.waUrl, '_blank', 'noopener');
    try {
      await post(`/admin/messages/${m.id}/manual-sent`);
      setList((l) => l.filter((x) => x.id !== m.id));
      toast(t('भेजा गया मार्क हुआ'));
    } catch (e) {
      toast(e.message, 'err');
      load();
    }
  }

  return (
    <div className="page">
      <h1 className="page-title">💬 {t('WhatsApp (ऑफिस से)')}</h1>
      <p className="muted tiny">{t('जिन माँ-बाप ने Telegram नहीं जोड़ा, उनके मैसेज यहाँ आते हैं। “WhatsApp खोलें” दबाएँ — मैसेज लिखा मिलेगा, बस भेजें। पिकअप वाले मैसेज सबसे ऊपर हैं।')}</p>
      <Link to="/telegram" className="btn btn-outline btn-sm mb">✈️ {t('माँ-बाप को Telegram से जोड़ें (मैसेज अपने आप जाएँगे)')}</Link>
      {!list ? <Spinner /> : list.length === 0 ? <Empty title={t('कोई मैसेज बाकी नहीं ✓')} /> : (
        <ul className="list">
          {list.map((m) => (
            <li key={m.id} className={`list-row col ${m.kind === 'pickup_request' ? 'urgent' : ''}`} data-testid="manual-msg">
              <div className="row between center-v">
                <span><span className={`chip ${m.kind === 'pickup_request' ? 'chip-red' : 'chip-grey'}`}>{t(KIND[m.kind] || m.kind)}</span> <b>{m.student?.name}</b> <small className="muted">{m.student?.className} · {m.to} · {time(m.createdAt)}</small></span>
              </div>
              <div className="tiny">{m.text}</div>
              {m.error && <small className="muted">{m.error}</small>}
              <button className="btn btn-wa btn-sm" onClick={() => send(m)}>{t('WhatsApp खोलें और भेजें')}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
