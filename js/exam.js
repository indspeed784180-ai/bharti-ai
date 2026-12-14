import { requireLogin } from "./auth.js";
import { loadContext } from "./data.js";
import { ensureScore } from "./grade.js";
import { examStates, canStartNow } from "./logic.js";
import { esc, toast } from "./ui.js";
import { db, doc, getDoc, setDoc, serverTimestamp } from "./fb.js";

const screen = document.getElementById("screen");
const examId = new URLSearchParams(location.search).get("e");
const back = (hash = "") => { location.href = "dashboard.html" + hash; };

let user, profile, meta, session, questions = [], subjects = [];
let resp = {}, marked = {}, seen = {};
let cur = 0, subj = "", endAt = 0, offset = 0, timer = null, submitting = false;

const storeKey = () => "ba_exam_" + session.id;
const save = () => { try { localStorage.setItem(storeKey(), JSON.stringify({ resp, marked, seen })); } catch (e) { /* ignore */ } };
const restore = () => {
  try {
    const d = JSON.parse(localStorage.getItem(storeKey()) || "null");
    if (d) { resp = d.resp || {}; marked = d.marked || {}; seen = d.seen || {}; }
  } catch (e) { /* ignore */ }
};
const fmtTime = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

requireLogin(async (u, p) => {
  user = u; profile = p;
  if (!p || !examId) return back();
  const premium = p.plan === "active" && p.expiresAt && p.expiresAt.toMillis() > Date.now();
  let ctx;
  try { ctx = await loadContext(u.uid); } catch (e) { screen.innerHTML = '<div class="card">Could not load the exam. Check your connection and reload.</div>'; return; }
  const st = examStates(ctx).find((s) => s.meta.id === examId);
  if (!st) return back();
  meta = st.meta;

  if (st.status === "inprogress") { session = st.last; return begin(); }
  if (!premium) return back("#account");
  if (st.status === "ready" || st.status === "retry") return intro(st);
  back();
});

// ------------------------------------------------------------ intro
function intro(st) {
  const c = meta.counts || {};
  const total = (c.ALL || 0) + (c[profile.state] || 0) || meta.questionCount;
  const time = profile.examTime || "18:00";
  const open = canStartNow(time);
  screen.innerHTML = `
    <div class="page-title">Day ${meta.dayNumber}: ${esc(meta.title)}</div>
    <div class="card">
      <div class="grid2">
        <div class="stat"><b>${total}</b><span>Questions</span></div>
        <div class="stat"><b>${meta.durationMin}</b><span>Minutes</span></div>
        <div class="stat"><b>+${meta.marksCorrect}</b><span>Per correct answer</span></div>
        <div class="stat"><b>-${meta.negative}</b><span>Per wrong answer</span></div>
      </div>
    </div>
    <div class="card"><h3>Instructions</h3>
      <ol class="steps">
        <li>You need ${meta.passPercent}% to pass and unlock the next day.</li>
        <li>The timer starts when you press Start and cannot be paused.</li>
        <li>You can switch between subjects and questions at any time.</li>
        <li>Answers are not marked right or wrong during the exam. You will see everything in your result.</li>
        <li>The exam is submitted automatically when time ends.</li>
        <li>Only one exam can be started per day.</li>
      </ol></div>
    <button class="btn" id="go" ${open ? "" : "disabled"}>${open ? (st.status === "retry" ? "Start retry" : "Start exam") : "Opens at " + fmtTime(time)}</button>
    <a class="btn ghost" href="dashboard.html">Back</a>`;
  document.getElementById("go").onclick = start;
}

async function start() {
  const btn = document.getElementById("go"); btn.disabled = true; btn.textContent = "Starting...";
  try {
    const ctx = await loadContext(user.uid); // re-check right before starting
    const st = examStates(ctx).find((s) => s.meta.id === examId);
    if (!st || !["ready", "retry"].includes(st.status)) return back();
    const attemptNo = (st.last ? st.last.attemptNo : 0) + 1;
    const id = `${user.uid}_${meta.id}_a${attemptNo}`;
    const t0 = Date.now();
    await setDoc(doc(db, "sessions", id), {
      uid: user.uid, examId: meta.id, dayNumber: meta.dayNumber, attemptNo, startedAt: serverTimestamp()
    });
    const snap = await getDoc(doc(db, "sessions", id));
    const startedAt = snap.data().startedAt.toMillis();
    offset = startedAt - t0; // device clock vs server clock
    session = { id, uid: user.uid, examId: meta.id, dayNumber: meta.dayNumber, attemptNo, startedAt };
    begin();
  } catch (e) {
    toast("Could not start the exam. Check your subscription and connection.", "err");
    btn.disabled = false; btn.textContent = "Start exam";
  }
}

// ------------------------------------------------------------ running
async function begin() {
  screen.innerHTML = '<div class="card muted">Loading questions...</div>';
  let qs;
  try {
    const snap = await getDoc(doc(db, "examQ", meta.id));
    qs = snap.data().questions;
  } catch (e) {
    screen.innerHTML = '<div class="card">Could not load the questions. <button class="btn" onclick="location.reload()">Try again</button></div>';
    return;
  }
  qs = qs.filter((q) => q.state === "ALL" || q.state === profile.state);
  subjects = [];
  qs.forEach((q) => { if (!subjects.includes(q.subject)) subjects.push(q.subject); });
  questions = subjects.flatMap((s) => qs.filter((q) => q.subject === s)); // grouped by subject
  endAt = session.startedAt + meta.durationMin * 60000;
  restore();
  cur = 0; subj = questions[0] ? questions[0].subject : "";
  if (questions[0]) seen[questions[0].id] = 1;
  window.onbeforeunload = (e) => { if (!submitting) { e.preventDefault(); e.returnValue = ""; } };
  draw();
  tick();
  timer = setInterval(tick, 1000);
}

const remaining = () => endAt - (Date.now() + offset);

function tick() {
  const ms = remaining();
  const el = document.getElementById("timer");
  if (el) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    el.textContent = (h ? h + ":" : "") + String(m).padStart(2, "0") + ":" + String(x).padStart(2, "0");
    el.classList.toggle("low", s <= 300);
  }
  if (ms <= 0 && !submitting) doSubmit(true);
}

function draw() {
  if (!questions.length) { screen.innerHTML = '<div class="card">No questions are available for this exam.</div>'; return; }
  const q = questions[cur];
  seen[q.id] = 1;
  const inSubj = questions.filter((x) => x.subject === q.subject);
  const posInSubj = inSubj.indexOf(q) + 1;
  const tabs = subjects.map((s) => {
    const list = questions.filter((x) => x.subject === s);
    const done = list.filter((x) => resp[x.id] !== undefined).length;
    return `<button data-s="${esc(s)}" class="${s === q.subject ? "active" : ""}">${esc(s)} (${done}/${list.length})</button>`;
  }).join("");
  const opts = q.options.map((o, i) => `
    <button class="opt ${resp[q.id] === i ? "sel" : ""}" data-o="${i}"><span class="l">${"ABCD"[i]}</span><span>${esc(o)}</span></button>`).join("");
  screen.innerHTML = `
    <div class="exam-top"><div class="ttl">Day ${meta.dayNumber}: ${esc(meta.title)}</div>
      <div class="timer" id="timer">--:--</div>
      <button class="btn sm" id="sub">Submit</button></div>
    <div class="subj-tabs">${tabs}</div>
    <div class="card">
      <div class="qhead"><span>Question ${cur + 1} of ${questions.length}</span><span>${esc(q.subject)} ${posInSubj}/${inSubj.length}</span></div>
      <div class="qtext">${esc(q.text)}</div>${opts}
      <div class="qbar">
        <button id="prev" ${cur === 0 ? "disabled" : ""}>Previous</button>
        <button class="m ${marked[q.id] ? "on" : ""}" id="mark">${marked[q.id] ? "Marked" : "Mark"}</button>
        <button id="clr">Clear</button>
        <button class="p" id="next">${cur === questions.length - 1 ? "Review" : "Next"}</button>
      </div>
    </div>
    <button class="btn fab sm" id="pal">Questions</button>`;
  tick();
  screen.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => {
    cur = questions.findIndex((x) => x.subject === b.dataset.s); draw();
  });
  screen.querySelectorAll("[data-o]").forEach((b) => b.onclick = () => {
    resp[q.id] = Number(b.dataset.o); save(); draw();
  });
  document.getElementById("prev").onclick = () => { cur--; draw(); };
  document.getElementById("next").onclick = () => { if (cur < questions.length - 1) { cur++; draw(); } else confirmSubmit(); };
  document.getElementById("mark").onclick = () => { if (marked[q.id]) delete marked[q.id]; else marked[q.id] = 1; save(); draw(); };
  document.getElementById("clr").onclick = () => { delete resp[q.id]; save(); draw(); };
  document.getElementById("pal").onclick = palette;
  document.getElementById("sub").onclick = confirmSubmit;
}

function sheet(html) {
  const o = document.createElement("div");
  o.className = "overlay";
  o.innerHTML = `<div class="sheet">${html}</div>`;
  o.addEventListener("click", (e) => { if (e.target === o) o.remove(); });
  document.body.appendChild(o);
  return o;
}

function palette() {
  const cells = questions.map((q, i) => {
    const cls = [resp[q.id] !== undefined ? "ans" : "", marked[q.id] ? "mk" : "", i === cur ? "cur" : "",
      resp[q.id] === undefined && seen[q.id] ? "seen" : ""].join(" ");
    return `<button class="${cls}" data-i="${i}">${i + 1}</button>`;
  }).join("");
  const o = sheet(`<h3>All questions</h3><div class="palette">${cells}</div>
    <div class="legend"><span><i style="background:var(--ok)"></i>Answered</span><span><i style="background:var(--purple)"></i>Marked</span>
    <span><i style="background:#6b3a3a"></i>Not answered</span><span><i style="background:#1b2540"></i>Not visited</span></div>
    <button class="btn ghost" id="cl">Close</button>`);
  o.querySelectorAll("[data-i]").forEach((b) => b.onclick = () => { cur = Number(b.dataset.i); o.remove(); draw(); });
  o.querySelector("#cl").onclick = () => o.remove();
}

function confirmSubmit() {
  const answered = questions.filter((q) => resp[q.id] !== undefined).length;
  const mk = Object.keys(marked).length;
  const o = sheet(`<h3>Submit exam?</h3>
    <p class="sub">Answered: <b>${answered}</b> &bull; Not answered: <b>${questions.length - answered}</b> &bull; Marked: <b>${mk}</b></p>
    <p class="sub">You cannot change your answers after submitting.</p>
    <button class="btn" id="yes">Yes, submit</button><button class="btn ghost" id="no">Keep working</button>`);
  o.querySelector("#no").onclick = () => o.remove();
  o.querySelector("#yes").onclick = () => { o.remove(); doSubmit(false); };
}

async function doSubmit(auto) {
  if (submitting) return;
  submitting = true;
  clearInterval(timer);
  document.querySelectorAll(".overlay").forEach((x) => x.remove());
  screen.innerHTML = `<div class="card"><h3>${auto ? "Time is up. " : ""}Submitting your answers...</h3><p class="sub">Please do not close this page.</p></div>`;
  try {
    await setDoc(doc(db, "attempts", session.id), {
      uid: user.uid, examId: meta.id, dayNumber: meta.dayNumber, attemptNo: session.attemptNo,
      state: profile.state, responses: resp, submittedAt: serverTimestamp()
    });
  } catch (e) {
    const late = e && e.code === "permission-denied";
    screen.innerHTML = `<div class="card warn"><h3>${late ? "Your answers could not be submitted" : "Could not submit"}</h3>
      <p class="sub">${late ? "The exam window has closed, so this attempt was not accepted. You can try again tomorrow."
                            : "Please check your internet connection. Your answers are saved on this device."}</p>
      ${late ? '<a class="btn" href="dashboard.html">Back to home</a>' : '<button class="btn" id="retry">Try again</button>'}</div>`;
    if (!late) document.getElementById("retry").onclick = () => { submitting = false; doSubmit(auto); };
    return;
  }
  try { await ensureScore(user.uid, session.id); } catch (e) { /* the result page will retry */ }
  try { localStorage.removeItem(storeKey()); } catch (e) { /* ignore */ }
  window.onbeforeunload = null;
  location.href = "result.html?s=" + encodeURIComponent(session.id);
}
