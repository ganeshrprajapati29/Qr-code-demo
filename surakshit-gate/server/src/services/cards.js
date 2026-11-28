const crypto = require('crypto');
const Student = require('../models/Student');
const { randomToken, sha256 } = require('../utils/crypto');

// QR content printed on the card. Random, reveals nothing about the child.
const PREFIX = 'SG1.';
const newCardToken = () => randomToken(18);
const qrContent = (token) => PREFIX + token;

// short card ID printed on the card (e.g. K7P2-9QXM); every new card gets a new one
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCardNo() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHA[crypto.randomInt(0, ALPHA.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
const newLinkCode = () => randomToken(9);

function parseQr(raw) {
  const s = String(raw || '').trim();
  if (!s.startsWith(PREFIX)) return null;
  const token = s.slice(PREFIX.length);
  return /^[A-Za-z0-9_-]{16,64}$/.test(token) ? token : null;
}

function retire(student) {
  student.revokedCards.push({ tokenHash: sha256(student.cardToken), revokedAt: new Date() });
}

// "कार्ड बंद करें": the printed card stops working at once; no working card until a new one is made
async function blockCard(student, byName) {
  if (student.cardBlocked) return student;
  retire(student);
  student.cardToken = newCardToken(); // unprinted placeholder, never shown while blocked
  student.cardBlocked = true;
  student.cardBlockedAt = new Date();
  student.cardBlockedBy = byName || '';
  await student.save();
  return student;
}

// new card with a new QR and a new card ID; any previous card stops working
async function reissueCard(student) {
  if (!student.cardBlocked) retire(student);
  student.cardToken = newCardToken();
  student.cardNo = newCardNo();
  student.cardVersion += 1;
  student.cardIssuedAt = new Date();
  student.cardBlocked = false;
  student.cardBlockedAt = null;
  student.cardBlockedBy = '';
  await student.save();
  return student;
}

async function findByCard(token) {
  const student = await Student.findOne({ cardToken: token });
  if (student && !student.cardBlocked) return { student, revoked: false };
  const old = await Student.findOne({ 'revokedCards.tokenHash': sha256(token) });
  if (old) return { student: old, revoked: true };
  return { student: null, revoked: false };
}

module.exports = { newCardToken, newCardNo, newLinkCode, qrContent, parseQr, blockCard, reissueCard, findByCard, PREFIX };
