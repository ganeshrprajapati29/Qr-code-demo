# Twilio WhatsApp (टेक्स्ट + बच्चे की फोटो)

**क्या होता है:** गार्ड QR स्कैन करता है → सर्वर `sendWhatsApp()` (`server/src/services/notify/twilio.js`) चलाता है →
Twilio को `Body` (मैसेज) + `MediaUrl` (बच्चे की फोटो का **साइन किया हुआ, 24 घंटे वाला पब्लिक HTTPS लिंक**) भेजता है → Twilio लिंक से फोटो लेकर WhatsApp पर भेजता है।
पिकअप में OTP + लिंक के साथ लेने वाले की फोटो जाती है। स्थिति (भेजा/पहुँचा/पढ़ा/फ़ेल) Twilio `/api/webhooks/twilio` पर बताता है (सिग्नेचर जाँचा जाता है)।

| फ़ाइल | काम |
|---|---|
| `server/src/services/notify/twilio.js` | `sendWhatsApp({ to, body, mediaUrl })`, टेम्पलेट वाला रास्ता, webhook सिग्नेचर |
| `server/src/services/mediaLink.js` | फोटो का पब्लिक लिंक `/api/public/m/<kind>/<expiry>/<sign>/<file>` (सिर्फ JPG/PNG, सिर्फ HTTPS साइट पर) |
| `server/src/services/notify/index.js` | हर मैसेज का रास्ता: Twilio → Telegram → ऑफिस की WhatsApp कतार |
| `server/src/routes/gate.js` | स्कैन पर “आया” मैसेज (अपने आप) |

## सेटअप (VPS)

```bash
curl -fsSL https://raw.githubusercontent.com/ganeshrprajapati29/Qr-code-demo/main/surakshit-gate/deploy/install.sh | \
  TWILIO_ACCOUNT_SID='AC…' TWILIO_AUTH_TOKEN='…' TWILIO_WHATSAPP_FROM='whatsapp:+1…' \
  TWILIO_TEST_TO='whatsapp:+91…' bash
```
- `TWILIO_TEST_TO` = **टेस्ट मोड**: सारे मैसेज इसी नंबर पर; और सिर्फ उसी बच्चे के, जिसके “माँ-बाप का मोबाइल” में यही नंबर है (बाकी बच्चों के मैसेज “टेस्ट मोड — नहीं भेजा”, ताकि 9 बजे के अलर्ट से स्पैम न हो)। असली इस्तेमाल में इसे खाली करें।
- फोटो तभी जाती है जब साइट **HTTPS** पर हो (installer Let's Encrypt लगाता है) और बच्चे की फोटो JPG/PNG हो।
- Twilio Console → WhatsApp sender → Status callback अपने आप हर मैसेज के साथ जाता है।

## अपना टेस्ट
1. एडमिन → बच्चे → + जोड़ें: अपना नाम, अपनी फोटो (📷), “माँ-बाप का मोबाइल” = टेस्ट नंबर → कार्ड PDF।
2. WhatsApp से Twilio नंबर पर `join <code>` भेजें (Sandbox / Trial) — इसके बाद 24 घंटे फ्री-टेक्स्ट जा सकता है।
3. गार्ड से कार्ड स्कैन करें → WhatsApp पर “… स्कूल पहुँच गए हैं” + फोटो।
4. या सेटिंग → “टेस्ट WhatsApp भेजें (फोटो के साथ)”।

## ध्यान दें — Twilio Trial
Twilio का नया WhatsApp Trial sender **सिर्फ टेम्पलेट (ContentSid) से** भेजता है (error 21654) और Trial अकाउंट पर टेम्पलेट नहीं बनते
(“This feature is not available on a Trial account”)। ऐप 21654 पर अपने आप टेम्पलेट (`{{1}}` टेक्स्ट और `{{1}}` + फोटो `{{2}}`) बनाकर भेजता है —
यह **अकाउंट Upgrade** होते ही चल जाएगा (24 घंटे की बातचीत की खिड़की में बिना Meta मंज़ूरी)। हमेशा के लिए (24 घंटे के बाहर भी) Meta से मंज़ूर
utility टेम्पलेट चाहिए: उनके SID `TWILIO_CONTENT_SID_TEXT` / `TWILIO_CONTENT_SID_MEDIA` में डालें। Twilio फ़ेल हो तो मैसेज ऑफिस की WhatsApp कतार में जाता है, खोता नहीं।
