const mongoose = require('mongoose');

const DEFAULTS = {
  schoolName: 'डेमो पब्लिक स्कूल',
  officePhone: '',
  otpTtlMin: 10,
  parentTimeoutMin: 5,
  pickupPhotoRetentionDays: 30,
  backupHour: 2,
  sessionName: '2026-27',
  dismissalTime: '12:00',
  repeatGraceMin: 2,
  absentAlertTime: '09:00',
  absentAlertEnabled: true,
  leftInsideAfterMin: 30,
  leftInsideEnabled: true,
  weeklyOff: [0],
  exitOtp: true,
};

const settingSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'main' },
    schoolName: { type: String, default: DEFAULTS.schoolName, maxlength: 80 },
    officePhone: { type: String, default: DEFAULTS.officePhone },
    otpTtlMin: { type: Number, default: DEFAULTS.otpTtlMin, min: 5, max: 10 },
    parentTimeoutMin: { type: Number, default: DEFAULTS.parentTimeoutMin, min: 2, max: 10 },
    pickupPhotoRetentionDays: { type: Number, default: DEFAULTS.pickupPhotoRetentionDays, min: 1, max: 365 },
    backupHour: { type: Number, default: DEFAULTS.backupHour, min: 0, max: 23 },
    sessionName: { type: String, default: DEFAULTS.sessionName, maxlength: 20 },
    // before this time (India) a second scan of a child who is inside raises an alert
    dismissalTime: { type: String, default: DEFAULTS.dismissalTime, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    // a repeat within this many minutes is treated as the guard scanning twice by mistake
    repeatGraceMin: { type: Number, default: DEFAULTS.repeatGraceMin, min: 0, max: 30 },
    // "बच्चा नहीं आया": parents of children not scanned by this time get a message
    absentAlertTime: { type: String, default: DEFAULTS.absentAlertTime, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    absentAlertEnabled: { type: Boolean, default: DEFAULTS.absentAlertEnabled },
    // "अंदर रह गया": home time + N minutes, children without an exit scan -> list to principal
    leftInsideAfterMin: { type: Number, default: DEFAULTS.leftInsideAfterMin, min: 5, max: 240 },
    leftInsideEnabled: { type: Boolean, default: DEFAULTS.leftInsideEnabled },
    weeklyOff: { type: [Number], default: DEFAULTS.weeklyOff }, // 0 = Sunday ... 6 = Saturday
    // every exit: camera takes the person's photo at the gate + OTP to the parent (no exit without OTP)
    exitOtp: { type: Boolean, default: DEFAULTS.exitOtp },
    lastBackupAt: { type: Date, default: null },
    // apitxt WhatsApp template names (Meta-approved) + language code ('' = the only language)
    waTemplates: {
      arrivalPhoto: { name: { type: String, default: '' }, lang: { type: String, default: '' } },
      arrival: { name: { type: String, default: '' }, lang: { type: String, default: '' } },
      status: { name: { type: String, default: '' }, lang: { type: String, default: '' } },
      pickupDone: { name: { type: String, default: '' }, lang: { type: String, default: '' } },
      otp: { name: { type: String, default: '' }, lang: { type: String, default: '' } },
    },
  },
  { timestamps: true }
);

settingSchema.statics.get = async function get() {
  let s = await this.findById('main');
  if (!s) s = await this.create({ _id: 'main' });
  return s;
};

module.exports = mongoose.model('Setting', settingSchema);
module.exports.DEFAULTS = DEFAULTS;
