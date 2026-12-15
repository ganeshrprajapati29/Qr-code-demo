import { useEffect, useRef, useState } from 'react';
import { fileToDataUrl, videoToDataUrl } from '../lib/image.js';
import { t } from '../i18n.jsx';

// Takes a photo: live camera when possible, phone's camera app as fallback.
// auto = seconds: once the camera is live it counts down and takes the photo by itself (gate exit)
export default function Camera({ onPhoto, facing = 'environment', auto = 0 }) {
  const video = useRef(null);
  const stream = useRef(null);
  const fileInput = useRef(null);
  const [state, setState] = useState('starting'); // starting | live | error
  const [error, setError] = useState('');
  const [mode, setMode] = useState(facing);
  const [count, setCount] = useState(0);
  const taken = useRef(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      setState('starting');
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: mode, width: { ideal: 1280 } }, audio: false });
        if (!alive) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        video.current.srcObject = s;
        await video.current.play();
        setState('live');
      } catch {
        if (alive) {
          setState('error');
          setError(t('लाइव कैमरा नहीं खुला। नीचे “फोन के कैमरे से फोटो लें” दबाएँ।'));
        }
      }
    })();
    return () => {
      alive = false;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, [mode]);

  function snap() {
    const v = video.current;
    if (!v?.videoWidth) return;
    taken.current = true;
    onPhoto(videoToDataUrl(v));
  }
  const snapRef = useRef(snap);
  snapRef.current = snap;

  // automatic photo: 3, 2, 1 … click
  useEffect(() => {
    if (!auto || state !== 'live' || taken.current) return undefined;
    let n = auto;
    setCount(n);
    const id = setInterval(() => {
      n -= 1;
      if (n > 0) return setCount(n);
      clearInterval(id);
      setCount(0);
      // wait until the video has a picture
      const tryShot = (k = 0) => { if (video.current?.videoWidth) snapRef.current(); else if (k < 20) setTimeout(() => tryShot(k + 1), 150); };
      tryShot();
    }, 1000);
    return () => clearInterval(id);
  }, [auto, state, mode]);

  async function fromFile(file) {
    if (!file) return;
    try {
      onPhoto(await fileToDataUrl(file));
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="camera">
      <div className="viewer tall">
        <video ref={video} playsInline muted className={state === 'live' ? '' : 'hidden'} />
        {state !== 'live' && <div className="viewer-ph">{state === 'starting' ? <div className="spinner light" /> : <p>{error}</p>}</div>}
        {state === 'live' && count > 0 && <div className="cam-count" data-testid="cam-count">{count}</div>}
        {state === 'live' && (
          <button className="cam-flip" onClick={() => setMode(mode === 'environment' ? 'user' : 'environment')} aria-label={t('कैमरा बदलें')}>⟲</button>
        )}
      </div>
      {state === 'live' && <button className="shutter" onClick={snap} aria-label={t('फोटो खींचो')}><span /></button>}
      <button className="btn btn-outline btn-block mt" onClick={() => fileInput.current?.click()}>📷 {t('फोन के कैमरे से फोटो लें')}</button>
      <input ref={fileInput} type="file" accept="image/*" capture={facing} hidden data-testid="camera-file" onChange={(e) => { fromFile(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}
