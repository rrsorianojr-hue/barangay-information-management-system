# Mandaug BIMS Android app

A native Android app (Capacitor) that opens the barangay website (`https://mandaug.onrender.com/app`) with:

- the right start page for whoever signs in (staff: Dashboard, residents: their portal),
- bottom tabs and a menu sheet made for phones,
- printing / Save as PDF through Android's print screen (documents, IDs, KP forms, reports),
- downloads (Excel, CSV, Word, PDF) into the phone's Downloads folder,
- camera for QR attendance scanning, photos and signatures,
- an offline page that opens the Offline Field App when there is no signal,
- an "update available" notice when a newer version is published.

Website changes appear in the app at once; a new app build is only needed when this folder changes.

## How it is built (free)

GitHub Actions builds the app (`.github/workflows/android-app.yml`) whenever `app/` changes, or by hand
(GitHub › Actions › Android app › Run workflow). The finished file is committed to
`public/downloads/MandaugBIMS.apk`, so Render publishes it at `/download-app`.

## Signing key (one-time setup)

The key is in `app/keystore/` on the barangay computer (not in git). Add two repository secrets in GitHub
(Settings › Secrets and variables › Actions › New repository secret):

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the whole text of `app/keystore/ANDROID_KEYSTORE_BASE64.txt` |
| `ANDROID_KEYSTORE_PASSWORD` | the text of `app/keystore/ANDROID_KEYSTORE_PASSWORD.txt` |

Keep a safe copy of `app/keystore/` (USB drive and the barangay Google Drive). Without the same key, phones
cannot install updates over the old app.

## Icons

`npm run icons` regenerates the Android icons and splash screen from `assets/` (made from `public/icon.svg`).
