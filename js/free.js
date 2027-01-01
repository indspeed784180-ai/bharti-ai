// Free exams: one on the day a user signs up, then one every Sunday (India time).
// The Firestore rules check the same thing with the server clock.
import { db, doc, getDoc, setDoc, writeBatch, serverTimestamp } from "./fb.js";
import { tsMs } from "./ui.js";

const IST = 19800000, DAY = 86400000;
const ist = (ms) => new Date(ms + IST);
export const dayKey = (ms = Date.now()) => { const d = ist(ms); return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`; };
export const isSunday = (ms = Date.now()) => ist(ms).getUTCDay() === 0;
export const isWelcomeDay = (p, now = Date.now()) => !!tsMs(p.createdAt) && dayKey(tsMs(p.createdAt)) === dayKey(now);
export const freeDay = (p, now = Date.now()) => (isWelcomeDay(p, now) ? "welcome" : isSunday(now) ? "sunday" : null);
// Start (00:00 IST) of today if it is Sunday, otherwise of the coming Sunday
export function nextSunday(now = Date.now()) {
  const start = Math.floor((now + IST) / DAY) * DAY - IST;
  return start + ((7 - ist(now).getUTCDay()) % 7) * DAY;
}

const useId = (uid) => `${uid}_${dayKey()}`;
export async function loadUse(uid) {
  const s = await getDoc(doc(db, "freeUse", useId(uid)));
  return s.exists() ? s.data() : null;
}
// The free-use record and the exam session are written together, so one free day gives one exam
export async function createFreeSession(uid, sessionId, session) {
  const b = writeBatch(db);
  b.set(doc(db, "freeUse", useId(uid)), { uid, examId: session.examId, at: serverTimestamp() });
  b.set(doc(db, "sessions", sessionId), session);
  await b.commit();
}
export const pickFreeExam = (metas, sessions, track, trackOf) => metas
  .filter((m) => trackOf(m.dayNumber) === track && !sessions.some((s) => s.examId === m.id) && !(tsMs(m.openAt) > Date.now()))
  .sort((a, b) => a.dayNumber - b.dayNumber)[0] || null;

// "Apply" for the coming Sunday: a reminder that the user has registered
export async function loadApply(uid) {
  const s = await getDoc(doc(db, "freeApps", uid));
  return s.exists() ? s.data().date || "" : "";
}
export async function applySunday(uid, sunday) {
  const date = dayKey(sunday);
  await setDoc(doc(db, "freeApps", uid), { uid, date, updatedAt: serverTimestamp() });
  return date;
}
