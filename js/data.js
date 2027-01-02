import { db, collection, getDocs, getDoc, doc, query, where } from "./fb.js";
import { tsMs } from "./ui.js";

// The admin panel keeps every live exam in one document (settings/examIndex), so opening the app
// costs 1 read instead of 1 read per exam. Until that document exists, the exams are read directly.
async function liveExams() {
  try {
    const s = await getDoc(doc(db, "settings", "examIndex"));
    if (s.exists() && Array.isArray(s.data().list)) return s.data().list;
  } catch (e) { /* read the exams directly */ }
  const snap = await getDocs(query(collection(db, "examMeta"), where("status", "==", "live")));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// Everything the user app needs about the logged-in user's progress
export async function loadContext(uid) {
  const [metas, scoreSnap, sessSnap, attSnap, setSnap] = await Promise.all([
    liveExams(),
    getDocs(query(collection(db, "scores"), where("uid", "==", uid))),
    getDocs(query(collection(db, "sessions"), where("uid", "==", uid))),
    getDocs(query(collection(db, "attempts"), where("uid", "==", uid))),
    getDoc(doc(db, "settings", "app"))
  ]);
  return {
    metas,
    scores: scoreSnap.docs.map((d) => ({ id: d.id, ...d.data(), gradedAt: tsMs(d.data().gradedAt) })),
    sessions: sessSnap.docs.map((d) => ({
      id: d.id,
      ...d.data(),
      startedAt: tsMs(d.data().startedAt) || Date.now()
    })),
    attemptIds: attSnap.docs.map((d) => d.id),
    settings: setSnap.exists() ? setSnap.data() : {}
  };
}
