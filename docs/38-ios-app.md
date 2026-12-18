# iPhone App

The iPhone app is the same Expo app as Android (`apps/native`). Its settings are
ready, but **no iPhone build has been made or tried on a real iPhone yet**.
Building and publishing need the owner's Apple and Expo accounts.

| Setting      | Value                                                                            |
| ------------ | -------------------------------------------------------------------------------- |
| Bundle ID    | `com.sajaldbansal.hisaab` (can't change after the first upload)                  |
| Version      | `version` in `apps/native/app.json`, the same for Android                        |
| Build number | Kept by EAS and raised on every preview and production build; don't set it       |
| Permissions  | Camera (bills, barcodes), photos (bills, logo, signature), Face ID (app lock)    |
| Devices      | iPhone and iPad (`supportsTablet`), so the App Store also asks for iPad pictures |

## Before publishing

These need a decision or work first:

1. **The server must be live.** A production build always uses
   `https://api.hisaab.sajaldbansal.com` with login on. Until that server runs,
   use the `preview` build.
2. **Account deletion.** Done: Settings → Account → Delete my account, as Apple asks
   (App Review guideline 5.1.1). Tell the reviewer where it is.
3. **Privacy policy.** Written at `/privacy` on the website. Fill in the operator name,
   contact email, hosting provider and date (`NEXT_PUBLIC_*` in `apps/web/.env.example`),
   have it checked, publish the website, then set `EXPO_PUBLIC_PRIVACY_URL` for the app
   and give App Store Connect the same link.
4. **Encryption question.** The books on the phone are encrypted with SQLCipher, not
   only with Apple's own encryption. App Store Connect asks about this for each
   build. Answer it yourself; the app settings leave it unanswered on purpose.

## Set up once

1. Join the [Apple Developer Program](https://developer.apple.com/programs/)
   (paid, yearly). To publish under a company name, enrol as an organisation;
   that needs a D-U-N-S number.
2. Create an Expo account and a project at [expo.dev](https://expo.dev).
3. In [App Store Connect](https://appstoreconnect.apple.com) → Apps → **+**, make a
   new iOS app with the bundle ID above.
4. On your computer:

```sh
npm install -g eas-cli
eas login
cd apps/native
export EXPO_PROJECT_ID=<project id from expo.dev>
export EXPO_OWNER=<your Expo account name>
```

Set the same two values as environment variables in the Expo project (development,
preview and production), because the build servers read them too. If the Expo
project's slug is not `native`, also set `EXPO_SLUG`.

On the first build, let EAS create the signing certificate and profile when it asks;
it keeps them on Expo's servers. Never commit a certificate, `.p8` key or password.

## Builds

| Command                                          | What you get                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------ |
| `eas build --platform ios --profile development` | Debug build for the iPhone Simulator on a Mac; run `bunx expo start` too |
| `eas device:create`                              | Registers a real iPhone; needed once per phone before a preview build    |
| `eas build --platform ios --profile preview`     | Installs on registered iPhones from a link. Demo books, no server        |
| `eas build --platform ios --profile production`  | The build for TestFlight and the App Store                               |

`direct` is Android only.

## TestFlight, then the App Store

```sh
eas submit --platform ios --profile production --latest
```

1. Sign in with the Apple account when asked. The build shows up in App Store
   Connect → TestFlight after Apple processes it.
2. Answer the encryption question, then add yourself as an internal tester.
   Testers outside your team need a short Apple review first.
3. Install the TestFlight app on the iPhone and go through the checks below.
4. For the App Store: add screenshots, description, privacy answers and a test
   login for the reviewer, choose the build and submit it for review.

## Check on a real iPhone

- Typing in a long form, a picker's search and the cancel sheet: the keyboard must
  not cover the field or the Save button.
- "Add new" inside a picker opens the next sheet.
- Scan an item barcode; photograph a bill; choose a photo from the gallery.
- Share a bill as PDF to WhatsApp, print one, and save an Excel and a Tally file.
- App lock with Face ID; close the app, go offline and open the books again.
