import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, post } from '../../api.js';
import { Spinner, Stat, ErrorBox } from '../../ui/bits.jsx';
import { useToast } from '../../ui/Toast.jsx';
import { todayKey, dayLabel, time } from '../../lib/format.js';
import { t, getLang } from '../../i18n.jsx';

export default function Today() {
  const toast = useToast();
  const [date, setDate] = useState(todayKey());
  const [r, setR] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [open, setOpen] = useState([]);
  const [manual, setManual] = useState(0);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [rep, al, pk] = await Promise.all([get(`/reports/today?date=${date}`), get('/alerts'), get(`/pickups?from=${todayKey()}&to=${todayKey()}`)]);
      setR(rep);
      setAlerts(al.alerts);
      setOpen(pk.pickups.filter((p) => p.status === 'awaiting_parent' || p.status === 'approved'));
      get('/admin/messages/manual').then((m) => setManual(m.messages.length)).catch(() => {});
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, [date]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  async function resolve(id) {
    await post(`/alerts/${id}/resolve`).catch(() => {});
    load();
  }
  async function officeDecision(p, decision) {
    try {
      await post(`/pickups/${p.id}/office-decision`, { decision, note: t('ऑफिस ने फोन पर पुष्टि की') });
      toast(decision === 'yes' ? t('हाँ दर्ज — गार्ड OTP मिलाकर सौंपेगा') : t('मना दर्ज — गार्ड को लाल चेतावनी'));
      load();
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  if (!r) return error ? <div className="page"><ErrorBox error={error} onRetry={load} /></div> : <Spinner />;
  const tot = r.totals;
  return (
    <div className="page">
      <div className="row between center-v">
        <h1 className="page-title">{date === todayKey() ? t('आज') : dayLabel(date)}</h1>
        <input type="date" className="date-input" value={date} max={todayKey()} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label={t('तारीख')} />
      </div>

      {r.holiday && <div className="banner banner-grey"><b>📅 {t('आज छुट्टी: {name}', { name: r.holiday })}</b></div>}
      {manual > 0 && (
        <Link to="/whatsapp" className="banner banner-amber link-banner" data-testid="manual-banner">
          <b>💬 {t('{n} मैसेज ऑफिस से WhatsApp पर भेजने बाकी', { n: manual })}</b>
          <span>{t('इन माँ-बाप ने Telegram नहीं जोड़ा है — खोलकर एक-एक भेजें')} →</span>
        </Link>
      )}
      {r.leftInside.length > 0 && (
        <div className="banner banner-red" role="alert" data-testid="left-inside">
          <b>🚨 {t('छुट्टी के बाद भी {n} बच्चे अंदर हैं', { n: r.leftInside.length })}</b>
          <span>{t('इनका बाहर जाने का स्कैन नहीं हुआ — क्लास, बाथरूम, बस जाँचें:')}</span>
          <ul className="mini-list">
            {r.leftInside.map((s) => <li key={s.id}><span><b>{s.name}</b> · {s.className}{s.rollNo && ` · ${t('रोल')} ${s.rollNo}`}</span><small>{t('आया {time}', { time: time(s.inAt) })}</small></li>)}
          </ul>
        </div>
      )}
      <div className="stats">
        <Stat label={t('कुल बच्चे')} value={tot.total} />
        <Stat label={t('आए')} value={tot.present} tone="green" />
        <Stat label={t('अभी स्कूल में')} value={tot.inside} tone="blue" />
        <Stat label={t('निकल गए')} value={tot.left} />
        <Stat label={t('नहीं आए')} value={tot.absent} tone="red" />
        {tot.onLeave > 0 && <Stat label={t('छुट्टी पर')} value={tot.onLeave} />}
      </div>

      {open.length > 0 && (
        <section className="mt">
          <h2 className="section-title">{t('चल रहे पिकअप')}</h2>
          {open.map((p) => (
            <div key={p.id} className={`card pickup-mini ${p.noResponse ? 'warn' : ''}`}>
              <div className="row gap">
                {p.photoUrl && <img className="picker-thumb sm" src={p.photoUrl} alt="" />}
                <div className="grow">
                  <b>{p.studentName}</b> <span className="muted">({p.className})</span>
                  <div className="tiny">{t('लेने आए')}: {p.pickerName}{p.relation && ` (${p.relation})`} · {time(p.otpSentAt)}</div>
                  <div className="tiny muted">{p.status === 'approved' ? t('माँ-बाप ने हाँ कहा — OTP का इंतज़ार') : p.noResponse ? t('⚠ माँ-बाप ने जवाब नहीं दिया') : t('माँ-बाप के जवाब का इंतज़ार')}</div>
                </div>
              </div>
              {p.status === 'awaiting_parent' && (
                <div className="office-box">
                  <span className="tiny">{t('ऑफिस बैकअप: माँ-बाप को फोन करके पूछें')}</span>
                  <div className="row gap wrap">
                    {p.guardianPhone && <a className="btn btn-outline btn-sm" href={`tel:${p.guardianPhone}`}>📞 {p.guardianPhone}</a>}
                    <button className="btn btn-green btn-sm" onClick={() => officeDecision(p, 'yes')}>{t('फोन पर हाँ')}</button>
                    <button className="btn btn-red btn-sm" onClick={() => officeDecision(p, 'no')}>{t('फोन पर मना')}</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {alerts.length > 0 && (
        <section className="mt">
          <div className="row between center-v">
            <h2 className="section-title">{t('अलर्ट ({n})', { n: alerts.length })}</h2>
            <Link to="/alerts" className="link">{t('सब देखें')}</Link>
          </div>
          {alerts.slice(0, 4).map((a) => (
            <div key={a.id} className="alert alert-red row between center-v">
              <span>{getLang() === 'en' ? a.textEn || a.text : a.text}<small className="block muted">{time(a.createdAt)}</small></span>
              <button className="link" onClick={() => resolve(a.id)}>{t('ठीक है')}</button>
            </div>
          ))}
        </section>
      )}

      <h2 className="section-title mt-lg">{t('क्लास-वार')}</h2>
      {r.classes.map((c) => (
        <div key={c.className} className="card class-card" data-testid={`class-${c.className}`}>
          <div className="row between center-v">
            <b className="big">{t('क्लास')} {c.className}</b>
            <span className="muted">{t('कुल {n}', { n: c.total })}</span>
          </div>
          <div className="bar"><i style={{ width: `${c.total ? (c.present / c.total) * 100 : 0}%` }} /></div>
          <div className="row gap wrap tiny">
            <span className="c-green">✔ {c.present} {t('आए')}</span>
            <span className="c-red">✕ {c.absent} {t('नहीं आए')}</span>
            <span>{t('अंदर {n}', { n: c.inside })}</span>
            <span>{t('निकले {n}', { n: c.left })}</span>
          </div>
          <Parade c={c} />
          {c.leaveList.length > 0 && <p className="tiny muted">🏖 {t('छुट्टी पर')}: {c.leaveList.map((x) => x.name).join(', ')}</p>}
          {c.absentList.length > 0 && (
            <details className="absent">
              <summary>{t('गैरहाज़िर ({n})', { n: c.absentList.length })}</summary>
              <p className="c-red">{c.absentList.map((s) => s.name + (s.rollNo ? ` (${s.rollNo})` : '')).join(', ')}</p>
            </details>
          )}
        </div>
      ))}
      {r.classes.length === 0 && <p className="muted">{t('अभी कोई बच्चा नहीं जोड़ा गया।')}</p>}
    </div>
  );
}

export function Parade({ c }) {
  if (!c.parade) return <div className="parade parade-none">{t('परेड गिनती: अभी नहीं डाली · गेट से अंदर:')} <b>{c.inside}</b></div>;
  const d = c.parade.diff;
  return (
    <div className={`parade ${c.parade.match ? 'parade-ok' : 'parade-bad'}`} data-testid="parade">
      <span>{t('गेट से अंदर')} <b>{c.inside}</b> · {t('परेड')} <b>{c.parade.count}</b></span>
      <b>{c.parade.match ? t('✔ सब पूरे हैं') : d < 0 ? '❌ ' + t('परेड में {n} बच्चे कम', { n: -d }) : '❌ ' + t('परेड में {n} ज़्यादा गिने', { n: d })}</b>
      <small>{c.parade.byName} · {time(c.parade.at)}</small>
    </div>
  );
}
