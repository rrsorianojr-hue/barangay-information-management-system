# B.I.M.S. mobile app

Every deployment provides a home-screen app at its own /download-app address. The browser uses that origin for its login, QR links and local storage.

## Native Android releases

Use an isolated checkout for each build. Run the following from app/, replacing both example values with the verified site and barangay name.

    node configure.cjs https://barangay.example.org "Example"
    npm ci --ignore-scripts
    npx cap sync android

Build a signed release from android/ using the existing signing setup. The Java namespace is shared. The application ID is derived from the domain so different sites can coexist. The old Mandaug package ID stays compatible.

Publish the signed file as native-builds/<hostname>/BIMS.apk alongside app-version.json containing the exact hostname and version, for example {"host":"barangay.example.org","version":"1.0.17"}. The server only offers matching builds. Leave the folder absent to use the browser install alone. The legacy main-branch Android workflow publishes only the original site. Do not publish a configured checkout through that workflow.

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
