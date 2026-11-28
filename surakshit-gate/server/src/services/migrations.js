const Student = require('../models/Student');
const User = require('../models/User');

// Card IDs and Telegram link codes for records created before these features existed.
// Native driver queries: internal filters, no user input.
async function backfill() {
  const { newCardNo, newLinkCode } = require('./cards');
  const coll = Student.collection;
  const rows = await coll
    .find({ $or: [{ cardNo: { $exists: false } }, { cardNo: '' }, { tgLinkCode: { $exists: false } }, { tgLinkCode: '' }] }, { projection: { cardNo: 1, tgLinkCode: 1 } })
    .toArray();
  for (const r of rows) await coll.updateOne({ _id: r._id }, { $set: { cardNo: r.cardNo || newCardNo(), tgLinkCode: r.tgLinkCode || newLinkCode() } });
  const users = await User.collection.find({ $or: [{ tgLinkCode: { $exists: false } }, { tgLinkCode: '' }] }, { projection: { _id: 1 } }).toArray();
  for (const u of users) await User.collection.updateOne({ _id: u._id }, { $set: { tgLinkCode: newLinkCode() } });
  return { students: rows.length, users: users.length };
}

module.exports = { backfill };
