const mongoose = require('mongoose');

// makes sure a daily job (absent / left-inside alerts) runs only once per day, even after restarts
const dailyJobSchema = new mongoose.Schema({
  job: { type: String, required: true },
  date: { type: String, required: true },
  at: { type: Date, default: Date.now },
  result: { type: mongoose.Schema.Types.Mixed, default: {} },
});
dailyJobSchema.index({ job: 1, date: 1 }, { unique: true });
module.exports = mongoose.model('DailyJob', dailyJobSchema);
