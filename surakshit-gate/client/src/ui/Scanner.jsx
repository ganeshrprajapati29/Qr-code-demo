import { useCallback, useEffect, useRef, useState } from 'react';
import { decodeFile, decodeVideo } from '../lib/qrdecode.js';
import { t } from '../i18n.jsx';

function cameraError(err) {
  const s = String(err?.name || err?.message || err);
  if (!window.isSecureContext) return t('कैमरा सिर्फ https:// लिंक पर चलता है।');
  if (/NotAllowed|Permission/i.test(s)) return t('कैमरा की इजाज़त नहीं मिली। ब्राउज़र सेटिंग में इस साइट को Camera की अनुमति दें।');
  if (/NotFound|Overconstrained/i.test(s)) return t('इस फोन में कैमरा नहीं मिला। “फोटो से” इस्तेमाल करें।');
  if (/NotReadable|in use|Could not start/i.test(s)) return t('कैमरा किसी दूसरे ऐप में चल रहा है। उसे बंद करके फिर कोशिश करें।');
  return t('कैमरा चालू नहीं हुआ। “फोटो से” से कोशिश करें।');
}

// Continuous QR scanner with duplicate-scan prevention (debounce):
// - a code is LOCKED the moment it is read; nothing else is read while onCode() is still running
// - the same code is ignored for at least `cooldownMs` AND until it has left the camera (not seen for
//   `goneMs`) and is shown again — holding a card in front of the camera gives exactly one scan
// - a different card can be scanned right away (once the previous request finished)
export default function Scanner({ onCode, cooldownMs = 5000, goneMs = 1200 }) {
  const video = useRef(null);
  const stream = useRef(null);
  const loop = useRef(0);
  const lock = useRef({ code: '', acceptedAt: 0, seenAt: 0, removed: true, busy: false });
  const cb = useRef(onCode);
  cb.current = onCode;
  const fileInput = useRef(null);
  const [state, setState] = useState('off'); // off | starting | on
  const [hold, setHold] = useState(false); // scanned card still in front of the camera
  const [error, setError] = useState('');

  const accept = useCallback((text) => {
    const now = Date.now();
    lock.current = { code: text, acceptedAt: now, seenAt: now, removed: false, busy: true };
    setHold(true);
    Promise.resolve()
      .then(() => cb.current(text))
      .catch(() => {})
      .finally(() => { lock.current.busy = false; });
  }, []);

  const emit = useCallback((text) => {
    const now = Date.now();
    const L = lock.current;
    if (L.busy) { if (text === L.code) L.seenAt = now; return; } // request still running: ignore everything
    if (text === L.code) {
      if (now - L.seenAt > goneMs) L.removed = true; // it left the camera and came back
      L.seenAt = now;
      if (!L.removed || now - L.acceptedAt < cooldownMs) return; // same card: ignore
    }
    accept(text);
  }, [accept, cooldownMs, goneMs]);

  const stop = useCallback(() => {
    clearTimeout(loop.current);
    loop.current = 0;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setState('off');
  }, []);

  const tick = useCallback(async () => {
    if (!stream.current) return;
    try {
      const text = await decodeVideo(video.current);
      if (text) emit(text);
      else if (lock.current.code && Date.now() - lock.current.seenAt > goneMs) setHold(false); // card taken away
    } catch { /* keep scanning */ }
    if (stream.current) loop.current = setTimeout(tick, 120);
  }, [emit, goneMs]);

  const start = useCallback(async () => {
    setError('');
    stop();
    setState('starting');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      stream.current = s;
      video.current.srcObject = s;
      await video.current.play();
      setState('on');
      tick();
    } catch (e) {
      stop();
      setError(cameraError(e));
    }
  }, [stop, tick]);

  useEffect(() => stop, [stop]);
  // pause the camera when the app goes to background (saves battery)
  useEffect(() => {
    const onHide = () => document.hidden && stream.current && stop();
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [stop]);

  async function scanFile(file) {
    if (!file) return;
    setError('');
    const text = await decodeFile(file).catch(() => null);
    if (!text) return setError(t('इस फोटो में QR नहीं मिला। कार्ड की साफ़, पास से फोटो लें।'));
    if (lock.current.busy) return;
    accept(text); // a photo is a deliberate action: always one scan
  }

  return (
    <div className="scanner">
      <div className={`viewer ${state === 'on' ? 'live' : ''}`}>
        <video ref={video} playsInline muted className={state === 'on' ? '' : 'hidden'} />
        {state === 'on' && <div className={`scan-frame ${hold ? 'locked' : ''}`} aria-hidden="true" />}
        {state === 'on' && hold && <div className="scan-hold" role="status">✓ {t('स्कैन हो गया — कार्ड हटाएँ')}</div>}
        {state !== 'on' && (
          <div className="viewer-ph">
            {state === 'starting' ? <div className="spinner light" /> : (
              <svg viewBox="0 0 24 24" width="54" height="54" aria-hidden="true"><path fill="currentColor" d="M4 4h5V2H2v7h2V4Zm11-2v2h5v5h2V2h-7ZM4 15H2v7h7v-2H4v-5Zm16 5h-5v2h7v-7h-2v5ZM7 7h4v4H7V7Zm6 0h4v4h-4V7Zm-6 6h4v4H7v-4Zm8 0h2v2h-2v-2Zm-2 2h2v2h-2v-2Z" /></svg>
            )}
            <p>{state === 'starting' ? t('कैमरा चालू हो रहा है…') : t('बच्चे का कार्ड कैमरे के सामने रखें')}</p>
          </div>
        )}
      </div>
      <div className="row gap mt">
        {state === 'on' ? (
          <button className="btn btn-outline grow" onClick={stop}>⏸ {t('कैमरा रोकें')}</button>
        ) : (
          <button className="btn btn-primary grow" onClick={start} disabled={state === 'starting'}>📷 {t('कैमरा चालू करें')}</button>
        )}
        <button className="btn btn-outline" onClick={() => fileInput.current?.click()} aria-label={t('फोटो से स्कैन')}>🖼 {t('फोटो से')}</button>
      </div>
      <input ref={fileInput} type="file" accept="image/*" hidden data-testid="scan-file" onChange={(e) => { scanFile(e.target.files?.[0]); e.target.value = ''; }} />
      {error && <p className="alert alert-red mt" role="alert">{error}</p>}
    </div>
  );
}
