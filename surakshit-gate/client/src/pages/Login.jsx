import { useState } from 'react';
import { useAuth } from '../auth.jsx';
import { post } from '../api.js';
import { LangSwitch } from '../i18n.jsx';
import { t } from '../i18n.jsx';

export default function Login() {
  const { login, loginOtp } = useAuth();
  const [mode, setMode] = useState('password'); // 'password' | 'otp'
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [otp, setOtp] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  function switchMode(m) {
    setMode(m);
    setError('');
    setInfo('');
    setOtp('');
    setSentTo('');
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) return setError(t('यूज़रनेम और पासवर्ड डालें'));
    setBusy(true);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  async function sendOtp(e) {
    e?.preventDefault();
    setError('');
    setInfo('');
    if (!username.trim()) return setError(t('यूज़रनेम डालें'));
    setBusy(true);
    try {
      const r = await post('/auth/otp/request', { username: username.trim() });
      if (!r.sent) setError(t('इस लॉगिन पर मोबाइल नंबर नहीं जुड़ा है। एडमिन से नंबर जुड़वाएँ या पासवर्ड से लॉगिन करें।'));
      else {
        setSentTo(r.to);
        setInfo(t('OTP {to} पर SMS से भेजा गया ({min} मिनट तक मान्य)', { to: r.to, min: r.ttlMin }));
      }
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  async function verify(e) {
    e.preventDefault();
    setError('');
    if (!/^\d{4,8}$/.test(otp)) return setError(t('OTP के अंक डालें'));
    setBusy(true);
    try {
      await loginOtp(username.trim(), otp);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <div className="login-card">
        <LangSwitch className="login-lang" />
        <img src="/icon.svg" alt="" width="72" height="72" />
        <h1>{t('सुरक्षित गेट')}</h1>
        <p className="muted">{t('स्कूल QR आईडी कार्ड · गेट स्कैन · सुरक्षित पिकअप')}</p>
        <div className="seg" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'password'} className={mode === 'password' ? 'on' : ''} onClick={() => switchMode('password')}>{t('पासवर्ड से')}</button>
          <button type="button" role="tab" aria-selected={mode === 'otp'} className={mode === 'otp' ? 'on' : ''} onClick={() => switchMode('otp')}>{t('मोबाइल OTP से')}</button>
        </div>
        {mode === 'password' ? (
          <form onSubmit={submit} className="form" noValidate>
            <label className="field">
              <span>{t('यूज़रनेम')}</span>
              <input value={username} onChange={(e) => setU(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" inputMode="text" />
            </label>
            <label className="field">
              <span>{t('पासवर्ड')}</span>
              <div className="input-affix">
                <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" />
                <button type="button" className="link" onClick={() => setShow(!show)}>{show ? t('छिपाएँ') : t('दिखाएँ')}</button>
              </div>
            </label>
            {error && <p className="alert alert-red" role="alert">{error}</p>}
            <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? t('लॉगिन हो रहा है…') : t('लॉगिन करें')}</button>
            <button type="button" className="link" onClick={() => switchMode('otp')}>{t('पासवर्ड भूल गए? OTP से लॉगिन करें')}</button>
          </form>
        ) : (
          <form onSubmit={sentTo ? verify : sendOtp} className="form" noValidate>
            <label className="field">
              <span>{t('यूज़रनेम')}</span>
              <input value={username} onChange={(e) => { setU(e.target.value); setSentTo(''); }} autoComplete="username" autoCapitalize="none" autoCorrect="off" />
            </label>
            {sentTo && (
              <label className="field">
                <span>{t('SMS वाला OTP')}</span>
                <input className="otp-input" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 8))} inputMode="numeric" autoComplete="one-time-code" autoFocus />
              </label>
            )}
            {info && <p className="alert alert-green" role="status">{info}</p>}
            {error && <p className="alert alert-red" role="alert">{error}</p>}
            <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? t('रुकें…') : sentTo ? t('OTP से लॉगिन करें') : t('OTP भेजें')}</button>
            {sentTo && <button type="button" className="link" disabled={busy} onClick={sendOtp}>{t('नया OTP भेजें')}</button>}
          </form>
        )}
        <p className="tiny muted">{t('माँ-बाप को लॉगिन की ज़रूरत नहीं — उन्हें मैसेज में सुरक्षित लिंक मिलता है।')}</p>
      </div>
    </div>
  );
}
