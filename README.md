# Bharti AI

Daily SSC-pattern exam app. Firebase (Auth + Firestore) on the free Spark plan, hosted on GitHub Pages.

## Pages

- `index.html` login and sign up
- `dashboard.html` home, exams, ranking, refer, account and subscription
- `exam.html` timed exam with subject switching, no right/wrong feedback during the exam
- `result.html` score, subject-wise report and answer review
- `admin/` admin panel: overview, users, payments, exams (CSV upload), settings

## First-time setup

1. `js/firebase-config.js` must contain your own Firebase keys (do not overwrite it).
2. Publish `firestore.rules` in Firebase Console > Firestore > Rules. The admin UID is already inside.
3. Open the admin panel, go to **Settings** and fill in price, plan length, UPI ID, WhatsApp and announcement.
4. Go to **Exams**, download the sample CSV, replace it with real questions and save as Live.

## Daily workflow

1. A user pays by UPI and enters the transaction ID in the app.
2. Admin > **Payments**: match the UTR with your UPI app, then press Approve. The plan starts for the configured number of days.
3. Add or publish new exams in **Exams**. Publish only the next few days as Live.

## CSV format

`subject, state, question, option A, option B, option C, option D, correct, explanation`

- `state` is `ALL` for common questions or a state name (for example `Bihar`) for state-level questions.
- `correct` is A, B, C or D.

## How the rules work

- One exam can be started per day. Passing unlocks the next day. Failing or missing an exam repeats the same exam the next day.
- Score = marks (correct x marks, minus negative marks) and +20 bonus points for each day passed.
- The server clock decides the exam start and the submit deadline.
- Questions load only after a user starts the exam. Correct answers load only after the user submits it.

## Known limits (free plan)

- Scores are calculated in the user's browser. Admin > Exams > **Re-grade** recalculates them on trusted code and fixes the leaderboard. A paid backend (Cloud Functions) would make this automatic.
- Payments are checked manually. There is no automatic payment gateway.
- There is no password reset yet. If a user forgets a password, they need a new account.
- Only publish upcoming exams as Live a few days ahead. A technical user with an active plan could read any Live exam's questions early.
