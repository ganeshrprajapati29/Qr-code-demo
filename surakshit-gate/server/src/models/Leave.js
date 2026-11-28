const mongoose = require('mongoose');

// a child's leave (parents told the school in advance): no absent alert on these days
const leaveSchema = new mongoose.Schema(
  {
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
    from: { type: String, required: true }, // YYYY-MM-DD
    to: { type: String, required: true },
    reason: { type: String, default: '', maxlength: 120 },
    byName: String,
  },
  { timestamps: true }
);
leaveSchema.index({ from: 1, to: 1 });
module.exports = mongoose.model('Leave', leaveSchema);
