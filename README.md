# Bharti AI

SSC daily exam app. Firebase (Auth + Firestore) + static hosting, free Spark plan.

## Setup (ek baar)

1. Firebase Console > Build > **Authentication** > Sign-in method > **Email/Password** ON.
2. Build > **Firestore Database** > Create database (production mode).
3. Project settings > Your apps > Web app banao > `firebaseConfig` copy karke `js/firebase-config.js` me paste karo.
4. Pehle khud ek account banao (app me signup). Phir Authentication > Users se apna **UID** copy karo.
5. `firestore.rules` me `PASTE_ADMIN_UID_HERE` ki jagah apna UID daalo.
6. Rules deploy: Firebase Console > Firestore > Rules me paste karke Publish, ya `firebase deploy --only firestore:rules`.
7. Hosting: `firebase deploy --only hosting` (private GitHub repo ke saath chalta hai), ya GitHub Pages (iske liye repo public chahiye).
8. Authentication > Settings > Authorized domains me apna hosting domain add karo.

## Login kaise kaam karta hai

User name + mobile + password daalta hai. Andar se mobile ko `number@bhartiai.app` email bana kar Firebase Email/Password login use hota hai. SMS/OTP ka kharcha nahi.

## Abhi bane files

- `firestore.rules`, `index.html` (login/signup), `js/auth.js`, `js/firebase-config.js`, `css/style.css`, `firebase.json`

## Agle steps

dashboard, exam, result, subscribe, refer, leaderboard, admin panel.
