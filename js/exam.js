import { requireLogin } from "./auth.js";
import { loadContext } from "./data.js";
import { ensureScore } from "./grade.js";
import { examStates, trackCtx, canStartNow, buildPaper, optionOrder, localize, dispDay, trackOfMeta, trackOfDay, isAssam, releaseAtMs, openAtMs } from "./logic.js";
import { getLang, nextLang, langList, langBtnLabel } from "./lang.js";
import { esc, toast, firstName, figure } from "./ui.js";
import { db, doc, getDoc, setDoc, serverTimestamp } from "./fb.js";
import { freeDay, loadUse, pickFreeExam, createFreeSession } from "./free.js";

const screen = document.getElementById("screen");
const examId = new URLSearchParams(location.search).get("e");
const back = (hash = "") => { location.href = "dashboard.html" + hash; };

let user, profile, meta, session, questions = [], subjects = [], seed = "", orders = {};
let freeRun = false;   // a user without premium taking a free exam
let resp = {}, marked = {}, seen = {};   // resp stores the ORIGINAL option index (before shuffling)
let cur = 0, endAt = 0, offset = 0, timer = null, submitting = false;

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
const fmtAt = (ms) => new Date(ms).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const leftStr = (ms) => {
  const s = Math.max(0, Math.ceil((ms - Date.now()) / 1000)), d = Math.floor(s / 86400);
  return (d ? d + "d " : "") + [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60].map((x) => String(x).padStart(2, "0")).join(":");
};
const paperSize = () => {
  if (meta.paperSize) return meta.paperSize;
  const c = meta.counts || {};
  return (c.ALL || 0) + (c[profile.state] || 0) || meta.questionCount;
};

requireLogin(async (u, p) => {
  user = u; profile = p;
  if (!p || !examId) return back();
  const premium = p.plan === "active" && p.expiresAt && p.expiresAt.toMillis() > Date.now();
  let ctx;
  try { ctx = await loadContext(u.uid); } catch (e) { screen.innerHTML = '<div class="card">Could not load the exam. Check your connection and reload.</div>'; return; }
  const em = ctx.metas.find((m) => m.id === examId);
  if (!em) return back();
  const st = examStates(trackCtx(ctx, trackOfMeta(em))).find((s) => s.meta.id === examId);
  if (!st) return back();
  meta = st.meta;
  if (trackOfMeta(meta) !== "ssc" && !isAssam(p)) return back();
  seed = u.uid + "|" + meta.id;

  if (st.status === "inprogress") { session = st.last; return begin(); }
  if (!premium) {
    if (ctx.sessions.some((s) => s.examId === examId) || !freeDay(p)) return back();
    let used = null;
    try { used = await loadUse(u.uid); } catch (e) { return back(); }
    const pick = pickFreeExam(ctx.metas, ctx.sessions, trackOfMeta(meta), trackOfDay);
    if (used || !pick || pick.id !== examId) return back();
    freeRun = true;
    return intro({ meta, status: "ready" });
  }
  if (["ready", "retry", "scheduled"].includes(st.status)) return intro(st);
  back();
});

// ------------------------------------------------------------ intro
function intro(st) {
  const time = profile.examTime || "18:00";
  const at = freeRun ? 0 : openAtMs(meta);
  const open = freeRun || (at ? Date.now() >= at : canStartNow(time));
  const sections = meta.quotas
    ? (meta.subjectOrder || Object.keys(meta.quotas)).filter((s) => meta.quotas[s])
        .map((s) => `<div class="item"><div class="t">${esc(s)}</div><b>${meta.quotas[s]}</b></div>`).join("")
    : "";
  screen.innerHTML = `
    <div class="topbar"><a class="btn sm ghost" href="dashboard.html">&larr; Back</a><div class="logo"><i class="mark"></i>BHARTI <span>AI</span></div></div>
    <div class="page-title">Day ${dispDay(meta.dayNumber)}: ${esc(meta.title)}</div>
    ${at && !open ? `<div class="card gold" style="text-align:center"><span class="chip gold">EXAM SCHEDULED</span>
      <h3 style="margin-top:10px">Get ready, ${esc(firstName(profile.name))}!</h3>
      <p class="sub">Your exam starts on <b>${fmtAt(at)}</b>. Revise calmly, keep a pen and paper ready and check your internet. All the best!</p>
      <div class="countdown" id="cd">${leftStr(at)}</div></div>` : ""}
    <div class="card">
      <div class="grid2">
        <div class="stat"><b>${paperSize()}</b><span>Questions</span></div>
        <div class="stat"><b>${meta.durationMin}</b><span>Minutes</span></div>
        <div class="stat"><b style="color:var(--ok)">+${meta.marksCorrect}</b><span>Per correct answer</span></div>
        <div class="stat"><b style="color:var(--danger)">-${meta.negative}</b><span>Per wrong answer</span></div>
      </div>
    </div>
    ${sections ? `<div class="card"><h3>Sections</h3>${sections}</div>` : ""}
    <div class="card"><h3>Instructions</h3>
      <ol class="steps">
        <li>You need ${meta.passPercent}% to pass${at || freeRun ? "" : " and unlock the next day"}.</li>
        ${freeRun ? "<li>This is your free exam for today. You get one attempt.</li>" : ""}
        <li>The timer starts when you press Start and cannot be paused.</li>
        <li>You can move between sections and questions at any time.</li>
        <li>Answers are not marked right or wrong during the exam. You will see everything in your result.</li>
        <li>The exam is submitted automatically when the time ends.</li>
        <li>Your paper is unique to you.${at || freeRun ? "" : " Only one exam can be started per day."}</li>
      </ol></div>
    <button class="btn" id="go" ${open ? "" : "disabled"}>${open ? (st.status === "retry" ? "Start retry" : "Start exam") : "Opens " + (at ? fmtAt(at) : "at " + fmtTime(time))}</button>`;
  document.getElementById("go").onclick = start;
  if (at && !open) {
    const tick = setInterval(() => {
      const el = document.getElementById("cd");
      if (!el) return clearInterval(tick);
      if (Date.now() >= at) { clearInterval(tick); intro({ ...st, status: "ready" }); } else el.textContent = leftStr(at);
    }, 1000);
  }
}

async function start() {
  const btn = document.getElementById("go"); btn.disabled = true; btn.textContent = "Starting...";
  try {
    const ctx = await loadContext(user.uid); // re-check right before starting
    let st = examStates(trackCtx(ctx, trackOfMeta(meta))).find((s) => s.meta.id === examId);
    if (freeRun) {
      const m = ctx.metas.find((x) => x.id === examId);
      st = m && freeDay(profile) && !ctx.sessions.some((s) => s.examId === examId) ? { meta: m, status: "ready" } : null;
    }
    if (!st || !["ready", "retry"].includes(st.status)) return back();
    meta = st.meta;
    const attemptNo = (st.last ? st.last.attemptNo : 0) + 1;
    const id = `${user.uid}_${meta.id}_a${attemptNo}`;
    const t0 = Date.now();
    const data = { uid: user.uid, examId: meta.id, dayNumber: meta.dayNumber, attemptNo, startedAt: serverTimestamp() };
    if (freeRun) await createFreeSession(user.uid, id, data);
    else await setDoc(doc(db, "sessions", id), data);
    const snap = await getDoc(doc(db, "sessions", id));
    const startedAt = snap.data().startedAt.toMillis();
    offset = startedAt - t0; // device clock vs server clock
    session = { id, uid: user.uid, examId: meta.id, dayNumber: meta.dayNumber, attemptNo, startedAt };
    begin();
  } catch (e) {
    toast(openAtMs(meta) ? "Could not start. The exam may not be open yet; check your phone clock, subscription and connection." : "Could not start the exam. Check your subscription and connection.", "err");
    btn.disabled = false; btn.textContent = "Start exam";
  }
}

// ------------------------------------------------------------ connection warning
function netBar() {
  let el = document.getElementById("netbar");
  if (navigator.onLine) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "netbar"; el.className = "netbar"; el.setAttribute("role", "alert"); document.body.appendChild(el); }
  el.textContent = submitting
    ? "No internet. Keep this page open. Your answers will be sent when you are back online."
    : "No internet. Keep this page open and turn your data on before you submit.";
}
window.addEventListener("online", netBar);
window.addEventListener("offline", netBar);

// ------------------------------------------------------------ running
async function begin() {
  screen.innerHTML = '<div class="card muted">Preparing your paper...</div>';
  let pool;
  try {
    const snap = await getDoc(doc(db, "examQ", meta.id));
    pool = snap.data().questions;
  } catch (e) {
    screen.innerHTML = '<div class="card">Could not load the questions. <button class="btn" onclick="location.reload()">Try again</button></div>';
    return;
  }
  questions = buildPaper({ questions: pool, meta, state: profile.state, seed });
  subjects = [];
  questions.forEach((q) => { if (!subjects.includes(q.subject)) subjects.push(q.subject); });
  orders = Object.fromEntries(questions.map((q) => [q.id, optionOrder(q, seed)]));
  endAt = session.startedAt + meta.durationMin * 60000;
  restore();
  cur = 0;
  if (questions[0]) seen[questions[0].id] = 1;
  window.onbeforeunload = (e) => { e.preventDefault(); e.returnValue = ""; }; // removed only after the answers are saved
  draw();
  netBar();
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

const counts = () => {
  let ans = 0, notAns = 0, mk = 0, nv = 0;
  questions.forEach((q) => {
    if (resp[q.id] !== undefined) ans++;
    else if (seen[q.id]) notAns++;
    else nv++;
    if (marked[q.id]) mk++;
  });
  return { ans, notAns, mk, nv };
};

function draw() {
  if (!questions.length) { screen.innerHTML = '<div class="card">No questions are available for this exam.</div>'; return; }
  const q0 = questions[cur];
  seen[q0.id] = 1;
  const lang = getLang(profile, questions), q = localize(q0, lang);
  const ord = orders[q.id];
  const inSubj = questions.filter((x) => x.subject === q.subject);
  const posInSubj = inSubj.indexOf(q0) + 1;
  const tabs = subjects.map((s) => {
    const list = questions.filter((x) => x.subject === s);
    const done = list.filter((x) => resp[x.id] !== undefined).length;
    return `<button data-s="${esc(s)}" class="${s === q.subject ? "active" : ""}">${esc(s)} <em>${done}/${list.length}</em></button>`;
  }).join("");
  const opts = ord.map((orig, k) => `
    <button class="opt ${resp[q.id] === orig ? "sel" : ""}" data-o="${orig}"><span class="l">${"ABCD"[k]}</span><span>${esc(q.options[orig])}</span></button>`).join("");
  const c = counts();
  screen.innerHTML = `
    <div class="exam-top"><div class="ttl">${esc(meta.title)}<small>${esc(firstName(profile.name))}</small></div>
      <div class="timer" id="timer">--:--</div>
      ${langList(profile, questions).length > 1 ? `<button class="btn sm ghost" id="lang">${langBtnLabel(profile, questions)}</button>` : ""}
      <button class="btn sm" id="sub">Submit</button></div>
    <div class="subj-tabs">${tabs}</div>
    <div class="card">
      <div class="qhead"><span>Question ${cur + 1} of ${questions.length}</span>
        <span class="marks"><b>+${meta.marksCorrect}</b> / <b class="neg">-${meta.negative}</b></span></div>
      <div class="qsub">${esc(q.subject)} &bull; ${posInSubj} of ${inSubj.length}</div>
      <div class="qtext">${esc(q.text)}</div>${figure(q)}${opts}
      <div class="qbar">
        <button id="prev" ${cur === 0 ? "disabled" : ""}>Previous</button>
        <button class="m ${marked[q.id] ? "on" : ""}" id="mark">${marked[q.id] ? "Marked" : "Mark"}</button>
        <button id="clr">Clear</button>
        <button class="p" id="next">${cur === questions.length - 1 ? "Review" : "Save &amp; Next"}</button>
      </div>
    </div>
    <div class="mini"><span class="d a"></span>${c.ans} <span class="d n"></span>${c.notAns} <span class="d k"></span>${c.mk} <span class="d v"></span>${c.nv}</div>
    <button class="btn fab sm" id="pal">Question palette</button>`;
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
  const lg = document.getElementById("lang");
  if (lg) lg.onclick = () => { nextLang(profile, questions); draw(); };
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
  const c = counts();
  const body = subjects.map((s) => {
    const cells = questions.map((q, i) => ({ q, i })).filter((x) => x.q.subject === s).map(({ q, i }) => {
      const cls = [resp[q.id] !== undefined ? "ans" : "", marked[q.id] ? "mk" : "", i === cur ? "cur" : "",
        resp[q.id] === undefined && seen[q.id] ? "seen" : ""].join(" ");
      return `<button class="${cls}" data-i="${i}">${i + 1}</button>`;
    }).join("");
    return `<div class="muted small" style="margin-top:12px">${esc(s)}</div><div class="palette">${cells}</div>`;
  }).join("");
  const o = sheet(`<h3>Question palette</h3>
    <div class="grid2" style="margin-bottom:6px">
      <div class="stat"><b style="color:var(--ok)">${c.ans}</b><span>Answered</span></div>
      <div class="stat"><b style="color:var(--danger)">${c.notAns}</b><span>Not answered</span></div>
      <div class="stat"><b style="color:var(--purple)">${c.mk}</b><span>Marked for review</span></div>
      <div class="stat"><b>${c.nv}</b><span>Not visited</span></div></div>
    ${body}
    <button class="btn ghost" id="cl">Close</button>`);
  o.querySelectorAll("[data-i]").forEach((b) => b.onclick = () => { cur = Number(b.dataset.i); o.remove(); draw(); });
  o.querySelector("#cl").onclick = () => o.remove();
}

function confirmSubmit() {
  const c = counts();
  const o = sheet(`<h3>Submit exam?</h3>
    <div class="grid3" style="margin:6px 0 10px">
      <div class="stat"><b style="color:var(--ok)">${c.ans}</b><span>Answered</span></div>
      <div class="stat"><b style="color:var(--danger)">${questions.length - c.ans}</b><span>Not answered</span></div>
      <div class="stat"><b style="color:var(--purple)">${c.mk}</b><span>Marked</span></div></div>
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
  netBar();
  // _q freezes the exact questions this user was given, so later edits to the pool never change the result
  const responses = { ...resp, _q: questions.map((q) => q.id) };
  try {
    await setDoc(doc(db, "attempts", session.id), {
      uid: user.uid, examId: meta.id, dayNumber: meta.dayNumber, attemptNo: session.attemptNo,
      state: profile.state, responses, submittedAt: serverTimestamp()
    });
  } catch (e) {
    const late = e && e.code === "permission-denied";
    if (late) window.onbeforeunload = null;
    screen.innerHTML = `<div class="card warn"><h3>${late ? "Your answers could not be submitted" : "Could not submit"}</h3>
      <p class="sub">${late ? "The exam window has closed, so this attempt was not accepted." + (profile.plan === "active" && profile.expiresAt && profile.expiresAt.toMillis() > Date.now() ? " You can try again tomorrow." : "")
                            : "Please check your internet connection. Your answers are saved on this device."}</p>
      ${late ? '<a class="btn" href="dashboard.html">Back to home</a>' : '<button class="btn" id="retry">Try again</button>'}</div>`;
    if (!late) {
      const again = () => { window.removeEventListener("online", again); submitting = false; doSubmit(auto); };
      document.getElementById("retry").onclick = again;
      window.addEventListener("online", again); // send by itself when the internet returns
    }
    return;
  }
  try { await ensureScore(user.uid, session.id); } catch (e) { /* the result page will retry */ }
  try { localStorage.removeItem(storeKey()); } catch (e) { /* ignore */ }
  window.onbeforeunload = null;

  // Show a polished confirmation screen and the exact release time configured by Admin.
  let releaseMs = 0;
  try {
    const [attemptSnap, metaSnap, setS] = await Promise.all([
      getDoc(doc(db, "attempts", session.id)),
      getDoc(doc(db, "examMeta", meta.id)),
      getDoc(doc(db, "settings", "app"))
    ]);
    const at = releaseAtMs(metaSnap.data(), attemptSnap.data().submittedAt.toMillis(), setS.data());
    releaseMs = at > Date.now() ? at : 0;
  } catch (e) { /* Keep the confirmation screen usable if schedule lookup fails. */ }

  const releaseLine = releaseMs
    ? `<div class="ba-release-box"><span class="ba-release-label">YOUR RESULT WILL BE AVAILABLE ON</span>
         <strong>${new Date(releaseMs).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</strong>
         <b>${new Date(releaseMs).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })}</b>
       </div><p class="ba-success-note">Your result is safely recorded. Please come back after the scheduled time to view your score.</p>`
    : `<div class="ba-release-box"><span class="ba-release-label">RESULT STATUS</span><strong>Ready to view</strong><b>Available now</b></div>
       <p class="ba-success-note">Your submission is saved. You can open your result from the button below.</p>`;

  screen.innerHTML = `
    <style>
      .ba-success-wrap{max-width:560px;margin:7vh auto 28px;padding:0 14px;text-align:center}
      .ba-success-card{position:relative;overflow:hidden;padding:30px 22px 24px;border:1px solid rgba(86,210,160,.28);border-radius:24px;
        background:radial-gradient(circle at 50% -10%,rgba(57,190,139,.19),transparent 48%),linear-gradient(155deg,#14233b,#0b1428 72%);
        box-shadow:0 18px 55px rgba(0,0,0,.28)}
      .ba-success-card:before{content:"";position:absolute;top:0;left:0;right:0;height:4px;background:linear-gradient(90deg,#ff9933,#fff,#138808)}
      .ba-success-icon{width:82px;height:82px;margin:0 auto 18px;border-radius:50%;display:grid;place-items:center;font-size:39px;color:#fff;
        background:linear-gradient(145deg,#28b77c,#16865d);box-shadow:0 0 0 9px rgba(40,183,124,.12),0 10px 30px rgba(25,170,111,.22)}
      .ba-success-kicker{font-size:11px;letter-spacing:2.2px;font-weight:800;color:#69d9a8;margin:0 0 8px}
      .ba-success-title{font-size:clamp(23px,6vw,30px);line-height:1.2;margin:0;color:#fff;font-weight:850}
      .ba-success-copy{color:#bdcbe0;line-height:1.65;margin:12px auto 22px;max-width:390px;font-size:14px}
      .ba-release-box{padding:18px 14px;margin:0 auto 16px;border:1px solid rgba(246,185,59,.3);border-radius:17px;
        background:linear-gradient(135deg,rgba(246,185,59,.12),rgba(246,185,59,.045))}
      .ba-release-label{display:block;color:#f6c967;font-size:10px;letter-spacing:1.5px;font-weight:800;margin-bottom:9px}
      .ba-release-box strong{display:block;color:#fff;font-size:17px;margin-bottom:5px}
      .ba-release-box b{display:block;color:#ffd77a;font-size:25px;letter-spacing:.4px}
      .ba-success-note{color:#b9c8dd;font-size:13px;line-height:1.6;margin:0 auto 20px;max-width:390px}
      .ba-success-actions{display:grid;gap:10px}.ba-success-actions .btn{width:100%;min-height:48px}
      .ba-success-foot{font-size:11px;color:#8092ad;margin:17px 0 0}
    </style>
    <div class="ba-success-wrap"><div class="ba-success-card">
      <div class="ba-success-icon" aria-hidden="true">✓</div>
      <p class="ba-success-kicker">BHARTI AI • SUBMISSION CONFIRMED</p>
      <h1 class="ba-success-title">Exam Submitted<br>Successfully!</h1>
      <p class="ba-success-copy">${esc(meta.title)}<br>Your answers have been submitted and your attempt has been recorded successfully.</p>
      ${releaseLine}
      <div class="ba-success-actions">
        <a class="btn" href="result.html?s=${encodeURIComponent(session.id)}">${releaseMs ? "View result status" : "View my result"}</a>
        <a class="btn ghost" href="dashboard.html">Back to Dashboard</a>
      </div>
      <p class="ba-success-foot">Thank you for practicing with Bharti AI. Keep learning, keep improving.</p>
    </div></div>`;
}
