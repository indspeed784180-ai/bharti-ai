// Grading and leaderboard helpers (Firebase side)
import {
  db, doc, getDoc, getDocs, setDoc, updateDoc, collection, query, where, serverTimestamp
} from "./fb.js";
import { gradeAttempt, totalPoints, weeklyPoints, weekKey } from "./logic.js";
import { firstName } from "./ui.js";

// Make sure the user has a public leaderboard card (first name only, no phone number)
export async function ensureBoard(uid, profile) {
  const ref = doc(db, "board", uid);
  const snap = await getDoc(ref);
  if (snap.exists()) return snap.data();
  const data = {
    name: firstName(profile.name),
    state: profile.state || "",
    referrerUid: profile.referredBy || null,
    points: 0,
    daysPassed: 0,
    days: {},
    updatedAt: serverTimestamp()
  };
  await setDoc(ref, data);
  return data;
}

// Recalculate the user's leaderboard card from all of their scores
export async function refreshBoard(uid) {
  const snap = await getDocs(query(collection(db, "scores"), where("uid", "==", uid)));
  const t = totalPoints(snap.docs.map((d) => d.data()));
  await updateDoc(doc(db, "board", uid), {
    points: t.points,
    daysPassed: t.daysPassed,
    days: t.days,
    wk: weekKey(),
    wkPoints: weeklyPoints(snap.docs.map((d) => d.data())),
    updatedAt: serverTimestamp()
  });
}

// Returns the score for a session. If the attempt was submitted but not yet scored, score it now.
export async function ensureScore(uid, sessionId) {
  const sref = doc(db, "scores", sessionId);
  const existing = await getDoc(sref);
  if (existing.exists()) return existing.data();

  const aSnap = await getDoc(doc(db, "attempts", sessionId));
  if (!aSnap.exists()) return null;
  const attempt = aSnap.data();

  const mS = await getDoc(doc(db, "examMeta", attempt.examId));
  if (!mS.exists()) return null;
  const meta = mS.data();
  const releaseMs = meta.resultReleaseAt && typeof meta.resultReleaseAt.toMillis === "function" ? meta.resultReleaseAt.toMillis() : 0;
  const submittedMs = attempt.submittedAt && typeof attempt.submittedAt.toMillis === "function" ? attempt.submittedAt.toMillis() : 0;
  const delayMs = Math.max(1, Number(meta.individualDelayMinutes || 60)) * 60000;
  const mode = meta.resultMode || "hybrid";
  const availableAt = mode === "individual" ? submittedMs + delayMs
    : (releaseMs && submittedMs < releaseMs ? releaseMs : submittedMs + delayMs);
  if (availableAt && Date.now() < availableAt) return null;
  const [qS, kS] = await Promise.all([
    getDoc(doc(db, "examQ", attempt.examId)),
    getDoc(doc(db, "examKeys", attempt.examId))
  ]);
  if (!qS.exists() || !kS.exists()) return null;

  const g = gradeAttempt({
    meta,
    questions: qS.data().questions,
    answers: kS.data().answers,
    attempt
  });

  const rec = {
    uid,
    examId: attempt.examId,
    dayNumber: attempt.dayNumber,
    attemptNo: attempt.attemptNo,
    total: g.total,
    correct: g.correct,
    wrong: g.wrong,
    skipped: g.skipped,
    marks: g.marks,
    maxMarks: g.maxMarks,
    percent: g.percent,
    passed: g.passed,
    points: g.points,
    by: "self",
    gradedAt: serverTimestamp()
  };
  try {
    await setDoc(sref, rec);
  } catch (e) {
    // Another tab may have scored it at the same moment
    const again = await getDoc(sref);
    if (again.exists()) return again.data();
    throw e;
  }
  try { await refreshBoard(uid); } catch (e) { /* leaderboard can catch up later */ }
  return rec;
}
