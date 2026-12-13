# BHARTI AI — 6-file starter

## Files
- `index.html` — single-page login/register/dashboard shell
- `style.css` — responsive dark navy and gold design
- `js/firebase.js` — Firebase initialization
- `js/app.js` — Firebase email/password authentication and basic profile creation
- `firestore.rules` — secure default rules starter
- `README.md` — setup notes

## GitHub upload
Extract this ZIP and upload all files while preserving paths. Keep `js/app.js` and `js/firebase.js` inside the `js` folder. `index.html`, `style.css`, `firestore.rules`, and `README.md` stay in the repository root.

## Important limitations
This is only an initial authentication/dashboard starter. It does NOT yet include verified previous-year questions, daily exam scheduling, secure server-side scoring, retries/pass gating, points, leaderboard, referral tracking, premium activation/30-day expiry, or a working admin panel.

Do not publish paid access or run real exams using this starter. Secure exam scoring, premium dates, points, and admin actions must be implemented on a trusted backend. The admin custom claim (`admin: true`) must be assigned securely with Firebase Admin SDK; never trust a frontend email check. Do not make Firestore rules public to make the app appear to work.

Use Firebase Authentication Email/Password, and deploy the site through a static host that serves ES modules over HTTPS (not by opening the HTML file directly).
