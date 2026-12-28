// Saved questions (kept on this device) and "report a mistake" (sent to the admin)
import { db, doc, setDoc, serverTimestamp } from "./fb.js";
import { toast, askText } from "./ui.js";

const key = (uid) => "bharti_saved_" + uid;
export function listSaved(uid) { try { return JSON.parse(localStorage.getItem(key(uid)) || "[]"); } catch (e) { return []; } }
function put(uid, list) { try { localStorage.setItem(key(uid), JSON.stringify(list.slice(0, 300))); } catch (e) { /* storage full or blocked */ } }
export const isSaved = (uid, id) => listSaved(uid).some((q) => q.id === id);

// q = { id, subject, text, options, answer, explanation }. Returns true when saved, false when removed.
export function toggleSaved(uid, q) {
  const l = listSaved(uid), i = l.findIndex((x) => x.id === q.id);
  if (i >= 0) { l.splice(i, 1); put(uid, l); return false; }
  l.unshift({ id: q.id, subject: q.subject, text: q.text, options: q.options, ...(q.img ? { img: q.img } : {}), answer: q.answer, explanation: q.explanation || "" });
  put(uid, l);
  return true;
}

export async function reportQuestion(uid, profile, q, source) {
  const note = await askText("What is wrong with this question?", "Wrong answer, typo, unclear... (optional)");
  if (note === null) return;
  const id = uid + "_" + String(source + "_" + q.id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  try {
    await setDoc(doc(db, "reports", id), {
      uid, name: String(profile.name || "").slice(0, 60), subject: String(q.subject || "").slice(0, 80), qid: String(q.id).slice(0, 80),
      source, text: String(q.text).slice(0, 600), note: note.slice(0, 300), status: "open", createdAt: serverTimestamp()
    });
    toast("Thank you. We will check this question.", "ok");
  } catch (e) { toast("You have already reported this question, or the report could not be sent.", "err"); }
}
