import { db, collection, getDocs, getDoc, doc, query, where } from "./fb.js";
import { tsMs } from "./ui.js";

// Everything the user app needs about the logged-in user's progress
export async function loadContext(uid) {
  const [metaSnap, scoreSnap, sessSnap, attSnap, setSnap] = await Promise.all([
    getDocs(query(collection(db, "examMeta"), where("status", "==", "live"))),
    getDocs(query(collection(db, "scores"), where("uid", "==", uid))),
    getDocs(query(collection(db, "sessions"), where("uid", "==", uid))),
    getDocs(query(collection(db, "attempts"), where("uid", "==", uid))),
    getDoc(doc(db, "settings", "app"))
  ]);
  return {
    metas: metaSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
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
