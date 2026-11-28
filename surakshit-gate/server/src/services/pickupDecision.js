const Pickup = require('../models/Pickup');
const HttpError = require('../utils/httpError');
const { raise } = require('./alerts');
const svc = require('./pickups');

// Parent's YES/NO, from the secure link page or the Telegram buttons. The first answer wins.
async function parentDecision(p, decision, via = 'link') {
  if (!['yes', 'no'].includes(decision)) throw new HttpError(400, 'हाँ या नहीं चुनें');
  await svc.refresh(p);
  if (p.status === 'expired') throw new HttpError(410, 'समय खत्म हो गया। स्कूल से नया लिंक माँगें।', { reason: 'EXPIRED' });
  if (p.status !== 'awaiting_parent') throw new HttpError(409, p.decision ? 'आपका जवाब पहले ही दर्ज हो चुका है' : 'यह पिकअप अब खुला नहीं है', { reason: 'DECIDED' });
  const updated = await Pickup.findOneAndUpdate(
    { _id: p._id, status: 'awaiting_parent' },
    { decision, decisionAt: new Date(), decisionBy: 'parent', status: decision === 'yes' ? 'approved' : 'denied', linkOpenedAt: p.linkOpenedAt || new Date() },
    { returnDocument: 'after' }
  );
  if (!updated) throw new HttpError(409, 'आपका जवाब पहले ही दर्ज हो चुका है', { reason: 'DECIDED' });
  if (decision === 'no') {
    await raise('parent_denied', { student: p.student, pickup: p._id, className: p.className }, { student: p.studentName, cls: p.className, picker: p.pickerName });
  }
  return updated;
}

module.exports = { parentDecision, via: null };
