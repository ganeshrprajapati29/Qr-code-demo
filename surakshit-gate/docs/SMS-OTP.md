# OTP: WhatsApp first, SMS backup (apitxt.com)

Every OTP goes on **WhatsApp first**. SMS (apitxt's default **sendOTP** API, works **without DLT**) is only the backup
when WhatsApp is not set up or fails.

- Pickup OTP: inside the WhatsApp pickup message (status template). SMS only if that WhatsApp did not go.
- Login OTP / parent number check: WhatsApp **otp** template (an *Authentication* template in apitxt, set in
  Settings → WhatsApp templates). SMS if that template is empty or the send fails.

| Where | Who gets the OTP | What it does |
|---|---|---|
| Pickup at the gate | Parent's mobile | Same 4-digit OTP as in the parent message. Parent says YES and tells the OTP only to the person who came. The guard never sees it. |
| Login → "With mobile OTP" / "Forgot password?" | Staff member's own mobile (set in **More → Logins**) | 6-digit OTP, valid 5 minutes, single use, 5 tries, 45 s between sends. After an OTP login the user can set a new password for 15 minutes without the old one. |
| Child → "Parent's number" | Parent's mobile | Parent tells the 4-digit OTP to the office → number marked "Verified by OTP". Changing the number clears it. |
| Settings → SMS OTP | Any number | "Send test OTP" to check the key. Shows test mode, SMS count and the last error. |

OTPs are stored only as hashes. The gate screen shows how the OTP went (WhatsApp, or SMS backup). If both fail (wrong number) the pickup still works, the screen says so, and the office gets an alert.

## Server settings (`/opt/surakshit-gate/shared/.env`)

```
APITXT_AUTHKEY=<key from apitxt>      # turns SMS OTP on
SMS_TEST_TO=9XXXXXXXXX                 # optional: ONLY this number gets SMS (demo with fake parents)
```

Remove `SMS_TEST_TO` (leave it empty) for real use, then `systemctl restart surakshit-gate`.

## Optional: normal SMS messages (sendMsg, needs DLT)

Arrival / exit / absent / pickup-done texts can also go as SMS with **sendMsg**. Indian rules need the DLT entity, sender ID and one approved template per message. When the client has them:

```
APITXT_SENDER=ABCDEF
APITXT_ROUTE=4
APITXT_PE_ID=<DLT entity id>
APITXT_TPL_ARRIVAL=<template id>   APITXT_TPL_EXIT=…   APITXT_TPL_ABSENT=…   APITXT_TPL_PICKUP_DONE=…
```

A kind without a template is simply not sent by SMS (WhatsApp / office queue keep working).
