# WhatsApp templates (apitxt.com)

Parent messages go as **Meta-approved WhatsApp templates** through apitxt
(`POST https://apitxt.com/api/sendWA`, same `APITXT_AUTHKEY` as SMS OTP).

## Which template is used for which message

| Message | Template (Settings name) | Variables sent |
|---|---|---|
| Child arrived (child has a JPG/PNG photo) | **arrivalPhoto** — IMAGE header | `{{1}}` parent, `{{2}}` child (class), `{{3}}` time, `{{4}}` school + child's photo as the header image |
| Child arrived (no photo) | **arrival** | `{{1}}` parent, `{{2}}` child, `{{3}}` time, `{{4}}` school |
| Left with parent, not arrived by 9:00, pickup request (YES/NO link + OTP), wrong-OTP alert | **status** | `{{1}}` parent, `{{2}}` child, `{{3}}` status text, `{{4}}` date, `{{5}}` time, `{{6}}` school |
| Pickup done (OTP correct) | **pickupDone** | `{{1}}` parent, `{{2}}` child, `{{3}}` person who took the child, `{{4}}` date, `{{5}}` time, `{{6}}` school |

The variable order matches the four templates the school created in apitxt (see `server/src/services/notify/apitxtwa.js`).
Variables never contain new lines or tabs, because Meta refuses those.

## Setup

1. In apitxt → WhatsApp → Templates, wait until each template shows **APPROVED**.
2. In the app, open **Settings → WhatsApp templates (apitxt)**. Type each template's exact name and language
   (`en`, `en_US` …, as shown on the template card). Press **Save templates**.
3. Press **Test** next to a template. The WhatsApp arrives on the test number, with the photo for the arrival-photo template.

Server `.env` (the installer writes these):

```
APITXT_AUTHKEY=<key>
APITXT_WA_PROJECT=PROJ_xxxxxxxxxxxx     # WhatsApp → Onboard → Project Ref ID
APITXT_WA_TEST_TO=9XXXXXXXXX            # optional: ONLY this number gets WhatsApp (falls back to SMS_TEST_TO)
MESSAGE_PROVIDER=auto
# starting template names ("name" or "name:lang"); Settings in the app overrides them
APITXT_WA_TPL_ARRIVAL_PHOTO=school_persent_:en
APITXT_WA_TPL_ARRIVAL=school:en_US
APITXT_WA_TPL_STATUS=
APITXT_WA_TPL_PICKUP_DONE=
```

The test number must NOT be the WhatsApp Business number itself: Meta refuses that with `(#100) Invalid parameter`.

## When a send fails

- **Template not approved / not found (203), no balance (301), plan inactive (204/403), network:** the message goes to
  Telegram if the parent has joined, otherwise to the office queue (**More → WhatsApp (to send from office)**).
  No message is lost. Settings shows the last error.
- **Wrong number (202):** the message is marked failed, the child's number is flagged and the office gets an alert.
- **Same message within 15 s (311):** treated as already sent.

The photo link is signed and expires after 24 hours. It only works on the HTTPS address, because WhatsApp downloads the photo from there.
