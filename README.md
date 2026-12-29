# Lob
Send files straight between devices (WebRTC). Website + Android app.

## Setup
1. In Firebase (gigglebytes-57111) > Realtime Database > Rules, add the `lob` block from `database.rules.json` inside your existing `rules`. Do not remove other apps' rules.
2. `web/config.js` is already filled in.
3. Push to github.com/sanchar303/lob (branch `main`). In Settings > Pages, set Source to **GitHub Actions**.
4. The website deploys itself. The APK is under Actions > latest run > Artifacts > `lob-apk` (Android 10+).

## Limits
- Direct transfer only: no relay (TURN), so some mobile and office networks will fail.
- No resume and no download links.
- "Nearby" means same public IP, so people behind a shared carrier IP can see each other. Always check the name before accepting.
- Browsers hold received files in memory; the Android app writes straight to storage.
- The database rules are open to anyone who knows a path. Signaling only, never files, but add Firebase Auth before wide public use.
