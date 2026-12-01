const mongoose = require('mongoose');

const ROLES = ['admin', 'principal', 'teacher', 'guard'];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    username: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[a-z0-9._-]{3,30}$/ },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ROLES, required: true },
    classes: { type: [String], default: [] }, // teacher's classes
    active: { type: Boolean, default: true },
    failedLogins: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    mobile: { type: String, default: '' }, // for OTP login (SMS)
    loginOtpHash: { type: String, default: '' },
    loginOtpExp: { type: Date, default: null },
    loginOtpTries: { type: Number, default: 0 },
    loginOtpSentAt: { type: Date, default: null },
    pwResetUntil: { type: Date, default: null },
    tgLinkCode: { type: String, default: '' },
    telegramChatId: { type: String, default: '' },
    telegramName: { type: String, default: '' },
  },
  { timestamps: true }
);

userSchema.methods.toPublic = function toPublic() {
  return {
    id: String(this._id),
    name: this.name,
    username: this.username,
    role: this.role,
    classes: this.classes,
    mobile: this.mobile ? `${this.mobile.slice(0, 2)}xxxxx${this.mobile.slice(-3)}` : '',
    hasMobile: Boolean(this.mobile),
    canResetPassword: Boolean(this.pwResetUntil && this.pwResetUntil > new Date()),
    active: this.active,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('User', userSchema);
module.exports.ROLES = ROLES;
