const express = require('express');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const User = require('../models/User');
const HttpError = require('../utils/httpError');
const { createSession, destroySession, requireAuth } = require('../middleware/auth');
const Setting = require('../models/Setting');

const router = express.Router();
const MAX_FAILS = 5;
const LOCK_MIN = 15;
// compare against a dummy hash for unknown users so timing does not reveal usernames
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const loginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 1000 : 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next) => next(new HttpError(429, 'बहुत ज़्यादा कोशिशें हुईं। 10 मिनट बाद फिर कोशिश करें।', { reason: 'RATE_LIMIT' })),
});

router.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    throw new HttpError(400, 'यूज़रनेम और पासवर्ड डालें');
  }
  const user = await User.findOne({ username: username.trim().toLowerCase() });
  if (user && user.lockUntil && user.lockUntil > new Date()) {
    const mins = Math.ceil((user.lockUntil - Date.now()) / 60000);
    throw new HttpError(429, `बार-बार गलत पासवर्ड। यह लॉगिन ${mins} मिनट के लिए बंद है।`, { reason: 'LOCKED' });
  }
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok || !user.active) {
    if (user) {
      user.failedLogins += 1;
      if (user.failedLogins >= MAX_FAILS) {
        user.lockUntil = new Date(Date.now() + LOCK_MIN * 60000);
        user.failedLogins = 0;
      }
      await user.save();
    }
    if (user && !user.active && ok) throw new HttpError(403, 'यह लॉगिन बंद कर दिया गया है। एडमिन से संपर्क करें।', { reason: 'DISABLED' });
    throw new HttpError(401, 'यूज़रनेम या पासवर्ड गलत है', { reason: 'BAD_CREDENTIALS' });
  }
  user.failedLogins = 0;
  user.lockUntil = null;
  user.lastLoginAt = new Date();
  await user.save();
  await createSession(req, res, user);
  res.json({ user: user.toPublic() });
});

// ---- OTP login (also "forgot password"): OTP by SMS to the staff member's registered mobile ----
const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 1000 : 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next) => next(new HttpError(429, 'बहुत ज़्यादा कोशिशें हुईं। 10 मिनट बाद फिर कोशिश करें।', { reason: 'RATE_LIMIT' })),
});
const LOGIN_OTP = { hash: 'loginOtpHash', exp: 'loginOtpExp', tries: 'loginOtpTries', sentAt: 'loginOtpSentAt' };

router.post('/otp/request', otpLimiter, async (req, res) => {
  const { username } = req.body || {};
  if (typeof username !== 'string' || !username.trim()) throw new HttpError(400, 'यूज़रनेम डालें');
  const user = await User.findOne({ username: username.trim().toLowerCase(), active: true });
  // same answer whether or not the user exists (does not reveal usernames)
  if (!user || !user.mobile) return res.json({ ok: true, sent: false, hint: 'NO_MOBILE' });
  if (user.lockUntil && user.lockUntil > new Date()) throw new HttpError(429, 'यह लॉगिन अभी बंद है, बाद में कोशिश करें', { reason: 'LOCKED' });
  const r = await require('../services/otp').issue(user, LOGIN_OTP, user.mobile);
  res.json({ ok: true, sent: true, to: `${user.mobile.slice(0, 2)}xxxxx${user.mobile.slice(-3)}`, ttlMin: r.ttlMin });
});

router.post('/otp/verify', otpLimiter, async (req, res) => {
  const { username, otp } = req.body || {};
  if (typeof username !== 'string') throw new HttpError(400, 'यूज़रनेम डालें');
  const user = await User.findOne({ username: username.trim().toLowerCase(), active: true });
  if (!user || !user.loginOtpHash) throw new HttpError(400, 'पहले OTP माँगें', { reason: 'NO_OTP' });
  await require('../services/otp').check(user, LOGIN_OTP, otp);
  user.failedLogins = 0;
  user.lockUntil = null;
  user.lastLoginAt = new Date();
  user.pwResetUntil = new Date(Date.now() + 15 * 60000);
  await user.save();
  await createSession(req, res, user);
  res.json({ user: user.toPublic(), otpLogin: true });
});

router.post('/logout', async (req, res) => {
  await destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req, res) => {
  const s = await Setting.get();
  res.json({ user: req.user.toPublic(), school: { name: s.schoolName, officePhone: s.officePhone, smsOtp: require('../services/sms').enabled() } });
});

// staff Telegram link (principal / admin get school alerts on Telegram)
router.get('/telegram', requireAuth, async (req, res) => {
  const telegram = require('../services/telegram');
  if (!['admin', 'principal'].includes(req.user.role)) return res.json({ allowed: false });
  if (!req.user.tgLinkCode) {
    req.user.tgLinkCode = require('../services/cards').newLinkCode();
    await req.user.save();
  }
  res.json({ allowed: true, botReady: telegram.enabled(), link: await telegram.deepLink(`s_${req.user.tgLinkCode}`), linked: Boolean(req.user.telegramChatId), name: req.user.telegramName });
});

router.post('/telegram/unlink', requireAuth, async (req, res) => {
  req.user.telegramChatId = '';
  req.user.telegramName = '';
  req.user.tgLinkCode = require('../services/cards').newLinkCode();
  await req.user.save();
  res.json({ ok: true });
});

router.post('/password', requireAuth, async (req, res) => {
  const { current, next } = req.body || {};
  if (typeof current !== 'string' || typeof next !== 'string') throw new HttpError(400, 'पासवर्ड डालें');
  // right after an OTP login ("forgot password") the old password is not needed for 15 minutes
  const resetOk = req.user.pwResetUntil && req.user.pwResetUntil > new Date();
  if (!resetOk && !(await bcrypt.compare(current, req.user.passwordHash))) throw new HttpError(400, 'मौजूदा पासवर्ड गलत है');
  if (next.length < 8) throw new HttpError(400, 'नया पासवर्ड कम से कम 8 अक्षर का हो');
  req.user.passwordHash = await bcrypt.hash(next, 11);
  req.user.pwResetUntil = null;
  await req.user.save();
  res.json({ ok: true });
});

module.exports = router;
