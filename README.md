# Lob
Send files straight between devices (WebRTC). Website + Android app.

## Setup
1. Create a Firebase project and a Realtime Database. Paste `database.rules.json` into its Rules tab.
2. Put the database URL and your site URL in `web/config.js`.
3. Push to a GitHub repo (branch `main`). In Settings > Pages, set Source to **GitHub Actions**.
4. The website deploys itself. The APK is under Actions > latest run > Artifacts > `lob-apk` (Android 10+).

## Limits
- Direct transfer only: no relay (TURN), so some mobile and office networks will fail.
- No resume and no download links.
- "Nearby" means same public IP, so people behind a shared carrier IP can see each other. Always check the name before accepting.
- Browsers hold received files in memory; the Android app writes straight to storage.
- The database rules are open to anyone who knows a path. Signaling only, never files, but add Firebase Auth before wide public use.
