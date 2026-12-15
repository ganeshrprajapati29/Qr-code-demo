import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { get, post } from '../../api.js';
import Camera from '../../ui/Camera.jsx';
import { Photo, Spinner, ErrorBox } from '../../ui/bits.jsx';
import { t } from '../../i18n.jsx';

const RELATIONS = ['पिता', 'माता', 'चाचा', 'चाची', 'मामा', 'दादा', 'दादी', 'नाना', 'भाई', 'बहन', 'ड्राइवर', 'पड़ोसी'];

export default function NewPickup() {
  const { studentId } = useParams();
  const navigate = useNavigate();
  const auto = useSearchParams()[0].get('auto') === '1'; // from the gate scan: photo by itself, then OTP straight away
  const [student, setStudent] = useState(null);
  const [photo, setPhoto] = useState('');
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get(`/gate/students/${studentId}`)
      .then((r) => {
        if (r.openPickupId) navigate(`/gate/pickup/${r.openPickupId}`, { replace: true });
        else setStudent(r.student);
      })
      .catch((e) => setError(e.message));
  }, [studentId, navigate]);

  async function send(e, img = photo) {
    e?.preventDefault();
    setError('');
    if (name.trim().length === 1) return setError(t('लेने वाले का नाम लिखें'));
    setBusy(true);
    try {
      const r = await post('/pickups', { studentId, pickerName: name.trim(), relation: relation.trim(), photo: img });
      navigate(`/gate/pickup/${r.pickup.id}`, { replace: true });
    } catch (err) {
      if (err.body?.pickupId) return navigate(`/gate/pickup/${err.body.pickupId}`, { replace: true });
      setError(err.message);
      setBusy(false);
    }
  }

  if (!student) return error ? <div className="page"><ErrorBox error={error} /></div> : <Spinner />;
  return (
    <div className="page">
      <button className="back" onClick={() => navigate('/gate')}>{t('← गेट')}</button>
      <div className="row gap center-v card">
        <Photo src={student.photoUrl} name={student.name} size={56} />
        <div><b>{student.name}</b><div className="muted">{t('क्लास')} {student.className} · {t('कोई और लेने आया है')}</div></div>
      </div>

      {!photo ? (
        <>
          <h2 className="step"><span>1</span> {auto ? t('कैमरा लेने वाले की तरफ़ करें — फोटो अपने आप खिंचेगी') : t('लेने वाले की फोटो लें')}</h2>
          <Camera onPhoto={(img) => { setPhoto(img); if (auto) send(null, img); }} auto={auto ? 3 : 0} />
        </>
      ) : auto ? (
        <div className="card center">
          <div className="picker-preview"><img src={photo} alt={t('लेने वाले की फोटो')} /></div>
          {busy ? <p><span className="spinner" /> {t('माँ-बाप को फोटो और OTP भेजा जा रहा है…')}</p> : (
            <>
              <ErrorBox error={error} />
              <button className="btn btn-primary btn-lg" onClick={() => send()}>{t('फिर से भेजें')}</button>
              <button type="button" className="btn btn-outline btn-sm mt" onClick={() => setPhoto('')}>{t('दोबारा फोटो')}</button>
            </>
          )}
        </div>
      ) : (
        <form onSubmit={send} className="form">
          <h2 className="step"><span>2</span> {t('नाम और रिश्ता लिखें')}</h2>
          <div className="picker-preview">
            <img src={photo} alt={t('लेने वाले की फोटो')} />
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setPhoto('')}>{t('दोबारा फोटो')}</button>
          </div>
          <label className="field">
            <span>{t('लेने वाले का नाम')} <small className="muted">({t('ज़रूरी नहीं')})</small></span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('जैसे: राकेश कुमार')} maxLength={60} autoFocus />
          </label>
          <div className="field">
            <span>{t('रिश्ता')}</span>
            <div className="chips">
              {RELATIONS.map((r) => (
                <button type="button" key={r} className={relation === t(r) ? 'chip-btn on' : 'chip-btn'} onClick={() => setRelation(t(r))}>{t(r)}</button>
              ))}
            </div>
            <input value={relation} onChange={(e) => setRelation(e.target.value)} placeholder={t('या खुद लिखें')} maxLength={40} />
          </div>
          <ErrorBox error={error} />
          <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? t('भेजा जा रहा है…') : t('माँ-बाप को फोटो और OTP भेजो')}</button>
          <p className="tiny muted center">{t('OTP सिर्फ माँ-बाप के फोन पर जाएगा। गार्ड को नहीं दिखेगा।')}</p>
        </form>
      )}
    </div>
  );
}
