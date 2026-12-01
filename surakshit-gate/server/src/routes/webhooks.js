const express = require('express');
const config = require('../config');
const Message = require('../models/Message');
const wa = require('../services/notify/whatsapp');
const { updateStatus } = require('../services/notify');

const router = express.Router();

// Meta webhook verification
router.get('/whatsapp', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && config.whatsapp.verifyToken && req.query['hub.verify_token'] === config.whatsapp.verifyToken) {
    return res.type('text/plain').send(String(req.query['hub.challenge'] || ''));
  }
  res.sendStatus(403);
});

// delivery statuses: sent / delivered / read / failed
router.post('/whatsapp', async (req, res) => {
  if (!wa.verifySignature(req.rawBody || Buffer.alloc(0), req.headers['x-hub-signature-256'])) return res.sendStatus(401);
  const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
  for (const entry of entries) {
    for (const change of entry?.changes || []) {
      for (const st of change?.value?.statuses || []) {
        if (typeof st?.id !== 'string') continue;
        const msg = await Message.findOne({ providerId: st.id });
        if (!msg) continue;
        const at = st.timestamp ? new Date(Number(st.timestamp) * 1000) : new Date();
        if (['sent', 'delivered', 'read'].includes(st.status)) await updateStatus(msg, st.status, { at });
        if (st.status === 'failed') {
          const err = st.errors?.[0] || {};
          await updateStatus(msg, 'failed', { at, error: `${err.code || ''} ${err.title || err.message || 'failed'}`.trim(), numberProblem: wa.isNumberError(err.code) });
        }
      }
    }
  }
  res.sendStatus(200);
});

// Twilio WhatsApp delivery status: queued / sent / delivered / read / failed / undelivered
const twilio = require('../services/notify/twilio');
router.post('/twilio', express.urlencoded({ extended: false, limit: '20kb' }), async (req, res) => {
  const url = `${config.publicUrl}${req.originalUrl}`;
  if (!twilio.validSignature(url, req.body || {}, req.headers['x-twilio-signature'])) return res.sendStatus(403);
  const { MessageSid, MessageStatus, ErrorCode } = req.body || {};
  if (typeof MessageSid === 'string') {
    const msg = await Message.findOne({ providerId: MessageSid });
    if (msg) {
      if (['sent', 'delivered', 'read'].includes(MessageStatus)) await updateStatus(msg, MessageStatus);
      if (['failed', 'undelivered'].includes(MessageStatus)) {
        const code = Number(ErrorCode);
        const why = code === 63016 ? 'outside the 24-hour WhatsApp window (needs an approved template)' : `error ${ErrorCode || MessageStatus}`;
        await updateStatus(msg, 'failed', { error: `Twilio: ${why}`, numberProblem: twilio.NUMBER_ERRORS.has(code) });
      }
    }
  }
  res.type('text/xml').send('<Response></Response>');
});

module.exports = router;
