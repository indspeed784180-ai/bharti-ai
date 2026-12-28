// Reads this user's submitted exams whose results are open, as one record per question
import { db, doc, getDoc, getDocs, collection, query, where } from "./fb.js";
import { attemptQuestions, releaseAtMs } from "./logic.js";

async function recordsOf(id, attempt, settings) {
  const cacheKey = "ba_hist_" + id;
  try { const c = sessionStorage.getItem(cacheKey); if (c) return JSON.parse(c); } catch (e) { /* ignore */ }
  const meta = (await getDoc(doc(db, "examMeta", attempt.examId))).data();
  if (Date.now() < releaseAtMs(meta, attempt.submittedAt.toMillis(), settings)) return [];
  const [qS, kS] = await Promise.all([getDoc(doc(db, "examQ", attempt.examId)), getDoc(doc(db, "examKeys", attempt.examId))]);
  const keys = kS.data().answers, expl = kS.data().explanations || {}, explAs = kS.data().explanationsAs || {}, explHi = kS.data().explanationsHi || {};
  const list = attemptQuestions(qS.data().questions, attempt, meta).map((q) => ({
    ...q,
    id: attempt.examId + ":" + q.id,
    as: q.as ? { ...q.as, e: explAs[q.id] || q.as.e } : undefined,
    hi: q.hi ? { ...q.hi, e: explHi[q.id] || q.hi.e } : undefined,
    attemptNo: attempt.attemptNo,
    answer: keys[q.id],
    explanation: expl[q.id] || "",
    picked: attempt.responses[q.id] ?? null
  }));
  try { sessionStorage.setItem(cacheKey, JSON.stringify(list)); } catch (e) { /* storage full */ }
  return list;
}

export async function loadHistory(uid) {
  const [atts, setS] = await Promise.all([
    getDocs(query(collection(db, "attempts"), where("uid", "==", uid))),
    getDoc(doc(db, "settings", "app"))
  ]);
  let failed = 0;
  const parts = await Promise.all(atts.docs.map((d) =>
    recordsOf(d.id, d.data(), setS.data()).catch(() => { failed++; return []; })));
  return { records: parts.flat(), failed };
}
