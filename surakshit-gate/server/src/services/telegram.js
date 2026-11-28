// Telegram bot: automatic, free messages to parents and staff.
// - Parents join by opening  t.me/<bot>?start=p_<child's link code>  (from the school / office)
// - Staff (principal, admin) join from "More → Telegram"  (start=s_<user's link code>)
// - Pickup requests arrive with the picker's photo and YES / NO buttons.
// The bot uses long polling (getUpdates): no webhook or extra HTTPS setup needed.
const fs = require('fs/promises');
const path = require('path');
const config = require('../config');

const state = { username: '', running: false, offset: 0, lastError: '', lastOkAt: null };
const enabled = () => Boolean(config.telegram.token);

async function api(method, body, isForm = false) {
  if (!enabled()) throw new Error('Telegram bot not configured');
  const res = await fetch(`${config.telegram.apiBase}/bot${config.telegram.token}/${method}`, {
    method: 'POST',
    headers: isForm ? undefined : { 'Content-Type': 'application/json' },
    body: isForm ? body : JSON.stringify(body || {}),
    signal: AbortSignal.timeout(method === 'getUpdates' ? 40000 : 15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) {
    const e = new Error(data.description || `Telegram HTTP ${res.status}`);
    e.code = data.error_code || res.status;
    // 403 = user blocked the bot / deleted chat; 400 chat not found
    e.chatGone = e.code === 403 || /chat not found|user is deactivated/i.test(e.message);
    throw e;
  }
  state.lastOkAt = new Date();
  return data.result;
}

async function username() {
  if (state.username || !enabled()) return state.username;
  try {
    state.username = (await api('getMe')).username || '';
  } catch (e) {
    state.lastError = e.message;
  }
  return state.username;
}

async function deepLink(code) {
  const u = await username();
  return u ? `https://t.me/${u}?start=${code}` : null;
}

function sendText(chatId, text, replyMarkup) {
  return api('sendMessage', { chat_id: chatId, text, disable_web_page_preview: true, ...(replyMarkup && { reply_markup: replyMarkup }) });
}

async function sendPhoto(chatId, filePath, caption, replyMarkup) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption.slice(0, 1024));
  if (replyMarkup) form.append('reply_markup', JSON.stringify(replyMarkup));
  const buf = await fs.readFile(filePath);
  form.append('photo', new Blob([buf]), path.basename(filePath));
  return api('sendPhoto', form, true);
}

const pickupButtons = (pickupId, lang) => ({
  inline_keyboard: [[
    { text: lang === 'en' ? '✓ Yes, send' : '✓ हाँ, भेज दो', callback_data: `pk:${pickupId}:y` },
    { text: lang === 'en' ? '✕ No, do not send' : '✕ नहीं, मत भेजो', callback_data: `pk:${pickupId}:n` },
  ]],
});

// Send one parent message to every Telegram chat linked to the child. Returns number delivered.
async function sendToParents(student, msg, { photoPath } = {}) {
  const Student = require('../models/Student');
  let ok = 0;
  let lastErr = null;
  for (const chat of student.telegramChats || []) {
    try {
      const markup = msg.kind === 'pickup_request' && msg.pickup ? pickupButtons(String(msg.pickup), msg.lang) : undefined;
      if (photoPath) {
        try {
          await sendPhoto(chat.chatId, photoPath, msg.text, markup);
        } catch (e) {
          if (e.chatGone) throw e;
          await sendText(chat.chatId, msg.text, markup); // photo failed: still send the text
        }
      } else {
        await sendText(chat.chatId, msg.text, markup);
      }
      ok++;
    } catch (e) {
      lastErr = e;
      if (e.chatGone) await Student.updateOne({ _id: student._id }, { $pull: { telegramChats: { chatId: chat.chatId } } });
    }
  }
  if (!ok && lastErr) throw lastErr;
  return ok;
}

// Principal / admin alerts on Telegram (both languages, staff may prefer either)
async function notifyStaff(textHi, textEn, roles = ['admin', 'principal']) {
  if (!enabled()) return 0;
  const User = require('../models/User');
  const staff = await User.find({ role: { $in: roles }, active: true, telegramChatId: { $nin: ['', null] } }).select('telegramChatId');
  let n = 0;
  for (const u of staff) {
    try {
      await sendText(u.telegramChatId, textEn && textEn !== textHi ? `${textHi}\n\n${textEn}` : textHi);
      n++;
    } catch (e) {
      if (e.chatGone) await User.updateOne({ _id: u._id }, { telegramChatId: '', telegramName: '' });
    }
  }
  return n;
}

const T = {
  hello: '🙏 नमस्ते! यह स्कूल का “सुरक्षित गेट” बॉट है।\nजुड़ने के लिए स्कूल से मिला लिंक खोलें।\n\nHello! This is the school\'s “Surakshit Gate” bot. Open the link you got from the school to join.',
  badCode: '❌ यह लिंक सही नहीं है या पुराना हो गया है। स्कूल से नया लिंक माँगें।\n\nThis link is not valid or has expired. Ask the school for a new link.',
  parentLinked: (s) => (s.guardianLang === 'en'
    ? `✅ Connected! You will now get messages here about ${s.name} (Class ${s.className}): arrival, leaving, absence and pickup requests.`
    : `✅ जुड़ गए! अब ${s.name} (क्लास ${s.className}) के आने, जाने, न आने और पिकअप के मैसेज यहीं आएँगे।`),
  staffLinked: (u) => `✅ ${u.name}: स्कूल के अलर्ट अब यहाँ आएँगे।\nSchool alerts will now come here.`,
  stopped: '👋 इस चैट से मैसेज बंद कर दिए गए। / Messages to this chat have been stopped.',
};

async function handleStart(chat, from, code) {
  const Student = require('../models/Student');
  const User = require('../models/User');
  const chatId = String(chat.id);
  const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ') || from?.username || '';
  if (/^p_[A-Za-z0-9_-]{8,40}$/.test(code)) {
    const s = await Student.findOne({ tgLinkCode: code.slice(2), active: true });
    if (!s) return sendText(chatId, T.badCode);
    if (!s.telegramChats.some((c) => c.chatId === chatId)) {
      if (s.telegramChats.length >= 4) s.telegramChats.shift(); // keep at most 4 family members
      s.telegramChats.push({ chatId, name, linkedAt: new Date() });
      if (s.phoneStatus === 'failed') { s.phoneStatus = 'ok'; s.phoneStatusNote = ''; }
      await s.save();
    }
    return sendText(chatId, T.parentLinked(s));
  }
  if (/^s_[A-Za-z0-9_-]{8,40}$/.test(code)) {
    const u = await User.findOne({ tgLinkCode: code.slice(2), active: true, role: { $in: ['admin', 'principal'] } });
    if (!u) return sendText(chatId, T.badCode);
    u.telegramChatId = chatId;
    u.telegramName = name;
    await u.save();
    return sendText(chatId, T.staffLinked(u));
  }
  return sendText(chatId, T.hello);
}

async function handleCallback(cb) {
  const Pickup = require('../models/Pickup');
  const Student = require('../models/Student');
  const { parentDecision } = require('./pickupDecision');
  const { updateStatus } = require('./notify');
  const chatId = String(cb.message?.chat?.id || cb.from?.id || '');
  const m = String(cb.data || '').match(/^pk:([a-f0-9]{24}):([yn])$/);
  const answer = (text) => api('answerCallbackQuery', { callback_query_id: cb.id, text, show_alert: true }).catch(() => {});
  if (!m) return answer('❌');
  const p = await Pickup.findById(m[1]);
  const student = p && (await Student.findById(p.student).select('telegramChats guardianLang'));
  const en = student?.guardianLang === 'en';
  // only a chat linked to this child may answer
  if (!p || !student || !student.telegramChats.some((c) => c.chatId === chatId)) return answer(en ? 'Not allowed' : 'अनुमति नहीं है');
  try {
    if (!p.linkOpenedAt) await Pickup.updateOne({ _id: p._id }, { linkOpenedAt: new Date() });
    if (p.message) await updateStatus(p.message, 'read').catch(() => {});
    const done = await parentDecision(p, m[2] === 'y' ? 'yes' : 'no', 'telegram');
    await api('editMessageReplyMarkup', { chat_id: chatId, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    const yes = done.decision === 'yes';
    await answer(yes ? (en ? '✓ Recorded: YES' : '✓ हाँ दर्ज हुआ') : (en ? '✕ Recorded: NO' : '✕ मना दर्ज हुआ'));
    await sendText(chatId, yes
      ? (en ? `✓ You said YES. Tell the OTP (in the message above) only to ${done.pickerName}. The guard will hand over the child only after matching it.` : `✓ आपने हाँ कहा। ऊपर वाले मैसेज का OTP सिर्फ ${done.pickerName} को बताएँ। गार्ड OTP मिलाकर ही बच्चा सौंपेगा।`)
      : (en ? '✕ You refused. The child will NOT be handed over; the guard and school were informed.' : '✕ आपने मना किया। बच्चा नहीं सौंपा जाएगा; गार्ड और स्कूल को सूचना चली गई।'));
  } catch (e) {
    const { translate } = require('../i18n');
    await answer(en ? translate(e.message, 'en') : e.message);
  }
}

async function handleUpdate(u) {
  try {
    if (u.callback_query) return await handleCallback(u.callback_query);
    const msg = u.message;
    if (!msg?.chat || msg.chat.type !== 'private' || typeof msg.text !== 'string') return;
    const [cmd, arg = ''] = msg.text.trim().split(/\s+/, 2);
    if (cmd === '/start') return await handleStart(msg.chat, msg.from, arg);
    if (cmd === '/stop') {
      const Student = require('../models/Student');
      const User = require('../models/User');
      const id = String(msg.chat.id);
      await Student.updateMany({ 'telegramChats.chatId': id }, { $pull: { telegramChats: { chatId: id } } });
      await User.updateMany({ telegramChatId: id }, { telegramChatId: '', telegramName: '' });
      return await sendText(id, T.stopped);
    }
    return await sendText(String(msg.chat.id), T.hello);
  } catch (e) {
    state.lastError = e.message;
  }
}

async function poll() {
  while (state.running) {
    try {
      const updates = await api('getUpdates', { offset: state.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
      for (const u of updates) {
        state.offset = u.update_id + 1;
        await handleUpdate(u);
      }
      state.lastError = '';
    } catch (e) {
      state.lastError = e.message;
      // 409 = another server is polling with the same token (e.g. a test copy)
      await new Promise((r) => setTimeout(r, e.code === 409 ? 15000 : 5000));
    }
  }
}

function start() {
  if (!enabled() || state.running || !config.telegram.polling) return false;
  state.running = true;
  api('deleteWebhook', { drop_pending_updates: false }).catch(() => {});
  username().then((u) => console.log(`[telegram] bot @${u || '?'} polling`));
  poll();
  return true;
}
const stop = () => { state.running = false; };

function status() {
  return { enabled: enabled(), username: state.username, running: state.running, lastError: state.lastError, lastOkAt: state.lastOkAt };
}

module.exports = { enabled, api, deepLink, username, sendText, sendPhoto, sendToParents, notifyStaff, handleUpdate, start, stop, status, state };
