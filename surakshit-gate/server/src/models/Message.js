const mongoose = require('mongoose');

const KINDS = ['arrival', 'exit', 'pickup_request', 'pickup_done', 'alert', 'absent', 'staff_alert', 'otp'];
// pending = waiting for the office to send it by hand on WhatsApp
// skipped = WhatsApp test mode (only test numbers) or a made-up demo number
const STATUSES = ['queued', 'pending', 'sent', 'delivered', 'read', 'failed', 'skipped'];

const messageSchema = new mongoose.Schema(
  {
    to: { type: String, required: true, index: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', index: true },
    pickup: { type: mongoose.Schema.Types.ObjectId, ref: 'Pickup', default: null },
    kind: { type: String, enum: KINDS, required: true },
    text: { type: String, required: true },
    lang: { type: String, enum: ['hi', 'en'], default: 'hi' },
    vars: { type: [String], default: [] },
    provider: { type: String, required: true },
    providerId: { type: String, default: null, index: true },
    status: { type: String, enum: STATUSES, default: 'queued' },
    error: { type: String, default: '' },
    manualBy: { type: String, default: '' },
    sentTo: { type: String, default: '' }, // where it really went (91XXXXXXXXXX)
    mediaUrl: { type: String, default: '' },
    channels: { type: [String], default: [] }, // e.g. ['whatsapp:school'] or ['apitxt-failed','manual']
    sentAt: Date,
    deliveredAt: Date,
    readAt: Date,
    failedAt: Date,
  },
  { timestamps: true }
);
messageSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Message', messageSchema);
module.exports.KINDS = KINDS;
