const mongoose = require('mongoose');

// school holidays: no absent alerts, no left-inside alerts
const holidaySchema = new mongoose.Schema(
  {
    date: { type: String, required: true, unique: true }, // YYYY-MM-DD
    name: { type: String, required: true, trim: true, maxlength: 80 },
    by: String,
  },
  { timestamps: true }
);
module.exports = mongoose.model('Holiday', holidaySchema);
