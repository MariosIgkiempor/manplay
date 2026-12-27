# Signing and releasing

Pushing a tag like `v0.3.0` runs `.github/workflows/release.yml`, which does two things:

- **Mac, Windows and Linux:** builds each one and publishes a GitHub release. The Mac app is signed
  with **Developer ID** and notarized by Apple, so it opens without a Gatekeeper warning. It is not
  sandboxed, so access to the home folder and `/Volumes`, the ffmpeg sidecar and USB export work as
  before. The in-app updater keeps reading `latest.json` from the release.
- **iPhone:** builds the app, signs it for App Store Connect and uploads it to **TestFlight**.
  Internal testers get it once Apple finishes processing, usually within 30 minutes. Each build
  expires after 90 days.

Both jobs stop with an error naming any secret below that is not set. Neither publishes an
unsigned build.

```bash
git tag v0.3.0 && git push origin v0.3.0
```

The tag sets the version people see (`0.3.0`). The iPhone build number is the run number plus the
attempt (`41.1`, or `41.2` on a retry), because App Store Connect refuses a build number it has
already seen for that version.

## One-time setup

The examples use team ID `ABCDE12345`; yours is under Membership on
[developer.apple.com/account](https://developer.apple.com/account).

### 1. App ID

Certificates, Identifiers & Profiles → Identifiers → **+** → App IDs → App.

- Bundle ID: **Explicit**, `app.dubpl8`. It must match `identifier` in `src-tauri/tauri.conf.json`.
- Capabilities: none. Background audio is set in `Info.ios.plist` and needs no capability.

### 2. A certificate signing request

Each certificate below starts from a CSR. Make the key and CSR with openssl, which needs no Xcode.
Use Homebrew's (`brew install openssl`): macOS's own `/usr/bin/openssl` does not know the `-legacy`
flag used below. Keychain Access → Certificate Assistant → Request a Certificate also works.

```bash
mkdir -p ~/dubpl8-signing && cd ~/dubpl8-signing
openssl req -new -newkey rsa:2048 -nodes -keyout devid.key -out devid.csr -subj "/CN=dubpl8 Developer ID"
openssl req -new -newkey rsa:2048 -nodes -keyout dist.key  -out dist.csr  -subj "/CN=dubpl8 Distribution"
```

Keep this folder out of the repo. The `.key` files are the private keys.

### 3. Developer ID Application certificate (Mac)

Certificates → **+** → **Developer ID Application**, profile type G2 Sub-CA, upload `devid.csr`,
and download `developerID_application.cer`. Only the Account Holder can make this certificate.

```bash
openssl x509 -inform DER -in developerID_application.cer -out devid.pem
# -legacy: macOS `security import` cannot read the newer encryption OpenSSL 3 uses by default.
openssl pkcs12 -export -legacy -inkey devid.key -in devid.pem -out devid.p12 -passout pass:CHOOSE_ONE
openssl x509 -in devid.pem -noout -subject   # the CN is the signing identity
```

The identity is the certificate's common name, for example
`Developer ID Application: Your Name (ABCDE12345)`.

### 4. Apple Distribution certificate and App Store profile (iPhone)

Certificates → **+** → **Apple Distribution**, then upload `dist.csr` and download
`distribution.cer`.

```bash
openssl x509 -inform DER -in distribution.cer -out dist.pem
openssl pkcs12 -export -legacy -inkey dist.key -in dist.pem -out dist.p12 -passout pass:CHOOSE_ONE
```

Profiles → **+** → Distribution → **App Store Connect**. Pick App ID `app.dubpl8` and the
certificate you just made. Name it `dubpl8 App Store` and download the `.mobileprovision`.

An **iOS App Development** profile looks the same once downloaded, but cannot go to TestFlight.
This prints `false` for the right kind:

```bash
security cms -D -i dubpl8_App_Store.mobileprovision | plutil -extract Entitlements.get-task-allow raw -
```

The profile and the certificate each expire a year after they are made. Renew both, then
update `IOS_MOBILE_PROVISION` (and `IOS_CERTIFICATE` with its password when the certificate
changes).

### 5. The app in App Store Connect

[appstoreconnect.apple.com](https://appstoreconnect.apple.com) → Apps → **+** → New App: iOS, name
`dubpl8`, bundle ID `app.dubpl8`, any SKU. TestFlight → Internal Testing → add a group with
**Enable automatic distribution** on, and yourself. Without it, each build has to be added to the
group by hand.

### 6. App Store Connect API key

Users and Access → Integrations → App Store Connect API → Team Keys → **+**. Role: **Developer**,
which can notarize and upload builds. Download `AuthKey_XXXXXXXXXX.p8`; it can be downloaded only
once. Note the **Key ID** and the **Issuer ID** shown above the list.

The Mac job notarizes with this key and the iPhone job uploads with it.

### 7. GitHub secrets

Repository → Settings → Secrets and variables → Actions → New repository secret. With the `gh`
CLI, run from the signing folder:

```bash
R=MariosIgkiempor/manplay
gh secret set APPLE_TEAM_ID              -R $R -b "ABCDE12345"
# Mac: Developer ID
base64 -i devid.p12 | gh secret set APPLE_CERTIFICATE -R $R
gh secret set APPLE_CERTIFICATE_PASSWORD -R $R -b "the devid.p12 password"
gh secret set APPLE_SIGNING_IDENTITY     -R $R -b "Developer ID Application: Your Name (ABCDE12345)"
# iPhone: Apple Distribution and the App Store profile
base64 -i dist.p12 | gh secret set IOS_CERTIFICATE -R $R
gh secret set IOS_CERTIFICATE_PASSWORD   -R $R -b "the dist.p12 password"
base64 -i "dubpl8_App_Store.mobileprovision" | gh secret set IOS_MOBILE_PROVISION -R $R
# Both: App Store Connect API key
gh secret set APPLE_API_ISSUER           -R $R -b "the Issuer ID"
gh secret set APPLE_API_KEY              -R $R -b "XXXXXXXXXX"   # the Key ID
gh secret set APPLE_API_KEY_P8           -R $R < AuthKey_XXXXXXXXXX.p8
```

Keep the existing `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. They sign
the updater artifacts, which is a separate job from Apple's signing.

Once the secrets are set, store the signing folder somewhere safe, such as a password manager or
an encrypted disk image, and delete it from the Mac.

## Export compliance

`ITSAppUsesNonExemptEncryption` is `false` in `src-tauri/Info.ios.plist`, so App Store Connect does
not ask about encryption for each build. dubpl8 encrypts with standard algorithms it brings itself
rather than Apple's: rustls for HTTPS, and the RustCrypto crates (AES) for the rekordbox database it
writes to USB drives. Apple asks for no document for that, except a French encryption declaration when the
app is on the App Store in France.

The key is a legal declaration. Look at it again before releasing on the App Store in France, or
before adding encryption that is not a published standard.

## Signing a Mac build locally

`tauri.conf.json` signs ad hoc (`"signingIdentity": "-"`), so `bun run tauri build` works on any Mac.
To sign and notarize a local build, install `devid.p12` in the login keychain, then:

```bash
APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (ABCDE12345)" \
APPLE_API_ISSUER=… APPLE_API_KEY=… APPLE_API_KEY_PATH=~/dubpl8-signing/AuthKey_….p8 \
bun run tauri build --bundles dmg
```

## When something fails

- **`errSecInternalComponent` or "no identity found" on the Mac:** the `.p12` was exported without
  `-legacy`, or `APPLE_SIGNING_IDENTITY` does not match the certificate's common name exactly.
- **Notarization "Invalid":** the job log has the submission ID. Run
  `xcrun notarytool log <id> --key … --key-id … --issuer …` to see which file was refused.
- **iPhone "No profile for team … matching …":** the profile is not an App Store Connect profile
  for `app.dubpl8`, or it was made with a different certificate than `IOS_CERTIFICATE`.
- **Upload "bundle version already used":** push a new tag, or re-run the job; a re-run is a new
  attempt and gets a new build number.
- **Keychain prompts after the first signed update:** builds signed ad hoc had a different
  signature every release, so macOS asked again for saved secrets (R2, Discogs) after each update.
  The first Developer ID build asks one last time. Later updates keep the same identity and do not
  ask.
