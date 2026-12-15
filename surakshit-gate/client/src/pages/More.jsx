import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, can } from '../auth.jsx';
import { post } from '../api.js';
import { useToast } from '../ui/Toast.jsx';
import Modal from '../ui/Modal.jsx';
import { roleLabel } from '../lib/format.js';
import { LangSwitch } from '../i18n.jsx';
import { t } from '../i18n.jsx';

export default function More() {
  const { user, logout } = useAuth();
  const [pw, setPw] = useState(Boolean(user.canResetPassword)); // just logged in by OTP: set a new password
  const items = [
    can(user, 'admin', 'principal') && ['/monthly', '📅', 'महीने की हाज़िरी'],
    can(user, 'admin', 'principal') && ['/pickups', '🧍', 'पिकअप रिकॉर्ड'],
    can(user, 'admin', 'principal') && ['/alerts', '⚠️', 'अलर्ट'],
    can(user, 'admin', 'principal') && ['/whatsapp', '📲', 'WhatsApp (ऑफिस से भेजने बाकी)'],
    can(user, 'admin', 'principal') && ['/messages', '💬', 'मैसेज और डेमो फोन'],
    can(user, 'admin', 'principal') && ['/cards', '🪪', 'QR कार्ड प्रिंट (PDF)'],
    can(user, 'admin', 'principal') && ['/teacher', '📋', 'परेड गिनती'],
    can(user, 'principal') && ['/gate', '🚪', 'गेट स्कैनर'],
    can(user, 'admin') && ['/users', '👥', 'लॉगिन (गार्ड, टीचर, प्रिंसिपल)'],
    can(user, 'admin') && ['/settings', '⚙️', 'सेटिंग, नया सत्र, बैकअप'],
  ].filter(Boolean);
  return (
    <div className="page">
      <h1 className="page-title">{t('और')}</h1>
      <div className="card profile">
        <b>{user.name}</b>
        <span className="muted">{user.username} · {roleLabel(user.role)}{user.classes?.length ? ` · ${t('क्लास')} ${user.classes.join(', ')}` : ''}</span>
      </div>
      {items.length > 0 && (
        <ul className="menu">
          {items.map(([to, icon, label]) => (
            <li key={to}><Link to={to}><span aria-hidden="true">{icon}</span>{t(label)}<i aria-hidden="true">›</i></Link></li>
          ))}
        </ul>
      )}
      <div className="card row between center-v"><b>{t('भाषा')} / Language</b><LangSwitch /></div>
      <ul className="menu">
        <li><button onClick={() => setPw(true)}><span aria-hidden="true">🔑</span>{t('पासवर्ड बदलें')}<i aria-hidden="true">›</i></button></li>
        <li><button onClick={logout} className="c-red"><span aria-hidden="true">⎋</span>{t('लॉगआउट')}<i aria-hidden="true">›</i></button></li>
      </ul>
      {can(user, 'admin', 'principal') && <StaffWhatsApp user={user} />}
      {pw && <PasswordModal reset={user.canResetPassword} onClose={() => setPw(false)} />}
    </div>
  );
}

// principal / admin: school alerts (blocked card, children left inside, refused pickups) come on WhatsApp
function StaffWhatsApp({ user }) {
  return (
    <div className="card" data-testid="staff-whatsapp">
      <div className="row between center-v"><b>🟢 {t('WhatsApp पर अलर्ट')}</b>{user.hasMobile ? <span className="chip chip-green">✓ {user.mobile}</span> : <span className="chip chip-grey">{t('मोबाइल नहीं')}</span>}</div>
      <p className="tiny muted">{t('कार्ड बंद होना/स्कैन होना, छुट्टी के बाद अंदर रह गए बच्चे, पिकअप में मना — सीधे आपके WhatsApp पर।')}</p>
      {!user.hasMobile && <p className="tiny muted">{t('एडमिन “लॉगिन” पेज में आपका मोबाइल नंबर डाले, तब अलर्ट आएँगे।')}</p>}
    </div>
  );
}

function PasswordModal({ onClose, reset }) {
  const toast = useToast();
  const { refresh } = useAuth();
  const [current, setC] = useState('');
  const [next, setN] = useState('');
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    try {
      await post('/auth/password', { current, next });
      toast(t('पासवर्ड बदल गया'));
      if (reset) refresh();
      onClose();
    } catch (err) {
      setError(err.message);
    }
  }
  return (
    <Modal title={t('पासवर्ड बदलें')} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        {reset ? <p className="alert alert-green">{t('OTP से लॉगिन हुआ। अब नया पासवर्ड बनाएँ (15 मिनट के अंदर)।')}</p>
          : <label className="field"><span>{t('मौजूदा पासवर्ड')}</span><input type="password" value={current} onChange={(e) => setC(e.target.value)} autoComplete="current-password" /></label>}
        <label className="field"><span>{t('नया पासवर्ड (कम से कम 8 अक्षर)')}</span><input type="password" value={next} onChange={(e) => setN(e.target.value)} autoComplete="new-password" /></label>
        {error && <p className="alert alert-red">{error}</p>}
        <button className="btn btn-primary">{t('सेव करें')}</button>
      </form>
    </Modal>
  );
}
