import { showAd } from "./ads.js";
import { important } from "./important.js";
// Practice by subject, Daily quiz + current affairs, and the free Demo exam.
// One page, three modes: practice.html?m=practice | daily | demo
import { requireLogin, isPremiumActive } from "./auth.js";
import { db, doc, getDoc } from "./fb.js";
import { optionOrder, hashStr, seededRandom, localize, isAssam, mistakesOf, subjectStats, fixKey } from "./logic.js";
import { loadHistory } from "./history.js";
import { getLang, nextLang, langList, langBtnLabel } from "./lang.js";
import { esc, figure } from "./ui.js";
import { toggleSaved, isSaved, listSaved, reportQuestion } from "./saved.js";

const screen = document.getElementById("screen");
const mode = new URLSearchParams(location.search).get("m") || "practice";
const TITLES = { practice: "Practice by subject", daily: "Daily quiz", demo: "Free demo exam", mistakes: "My Mistakes", progress: "My progress" };
const LOGO = '<div class="logo"><i class="mark"></i>BHARTI <span>AI</span></div>';
const top = () => `<div class="topbar"><a class="btn sm ghost" href="dashboard.html">&larr; Home</a>${LOGO}</div>`;
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
let U = null, P = null, PRICE = 0, SETTINGS = {};

requireLogin(async (user, profile) => {
  U = user; P = profile;
  if (!profile) { location.href = "dashboard.html"; return; }
  try { const s = await getDoc(doc(db, "settings", "app")); SETTINGS = s.data() || {}; PRICE = Number(SETTINGS.price) || 0; } catch (e) { /* optional */ }
  const premium = isPremiumActive(profile);
  try {
    if (mode === "demo") return await demo(premium);
    if (mode === "daily") return await daily(premium);
    if (mode === "important") return await important(screen, top(), premium, SETTINGS);
    if (!premium) return lock();
    if (mode === "mistakes") return await mistakes();
    if (mode === "progress") return await progress();
    return await practice();
  } catch (e) {
    screen.innerHTML = top() + '<div class="card">Could not load this page. Please check your connection and try again.</div>';
  }
});

function lock() {
  screen.innerHTML = top() + `<div class="card gold"><span class="chip gold">PREMIUM</span>
    <h3 style="margin-top:8px">${esc(TITLES[mode] || "This feature")} is for subscribers</h3>
    <p class="sub">Subscribe to unlock daily exams, unlimited subject practice and the daily quiz${PRICE ? ` for ₹${PRICE}` : ""}.</p>
    <a class="btn" href="dashboard.html#account">Subscribe now</a>
    <a class="btn ghost" href="practice.html?m=demo">Try the free demo exam</a></div>`;
}

// ---------------------------------------------------------------- shared quiz runner
// qs: [{id, subject, text, options, answer, explanation}]
// feedback=true: instant right/wrong after each answer. feedback=false: exam style, review at the end.
function runQuiz({ title, qs, feedback, marks, onDone }) {
  const seed = `${U.uid}|${mode}|${Date.now()}`;
  const ord = {}; qs.forEach((q) => { ord[q.id] = optionOrder(q, seed); });
  const picked = {}; let cur = 0;

  function draw() {
    const q0 = qs[cur], q = localize(q0, getLang(P, qs)), o = ord[q.id], done = picked[q.id] !== undefined;
    const opts = o.map((orig, k) => {
      let cls = "";
      if (feedback && done) cls = orig === q.answer ? "right" : orig === picked[q.id] ? "wrong" : "";
      else if (!feedback && picked[q.id] === orig) cls = "sel";
      return `<button class="opt ${cls}" data-o="${orig}" ${feedback && done ? "disabled" : ""}><span class="l">${"ABCD"[k]}</span><span>${esc(q.options[orig])}</span></button>`;
    }).join("");
    const last = cur === qs.length - 1;
    screen.innerHTML = `${top()}
      <div class="card"><div class="qhead"><span>${esc(title)} &bull; ${cur + 1} of ${qs.length}</span>${langList(P, qs).length > 1 ? `<button class="mini" id="lang">${langBtnLabel(P, qs)}</button>` : ""}</div>
        <div class="bar"><i style="width:${((cur + (done ? 1 : 0)) / qs.length) * 100}%"></i></div>
        <div class="qsub">${esc(q.subject)}</div>
        <div class="qtext">${esc(q.text)}</div>${figure(q)}${opts}
        ${feedback && done ? `<div class="expl ${picked[q.id] === q.answer ? "ok" : "bad"}"><b>${picked[q.id] === q.answer ? "Correct" : "Incorrect. Right answer: " + esc(q.options[q.answer])}</b>${q.explanation ? "<br>" + esc(q.explanation) : ""}</div>` : ""}
        ${feedback && done ? `<div class="rowbtns"><button class="mini" id="sv">${isSaved(U.uid, q.id) ? "Saved (tap to remove)" : "Save question"}</button><button class="mini" id="rp">Report a mistake</button></div>` : ""}
        <div class="qbar">
          ${feedback ? "" : `<button id="prev" ${cur === 0 ? "disabled" : ""}>Previous</button>`}
          ${feedback ? "" : `<button id="clr">Clear</button>`}
          <button class="p" id="next" ${feedback && !done ? "disabled" : ""}>${last ? "Finish" : "Next"}</button>
        </div></div>`;
    screen.querySelectorAll("[data-o]").forEach((b) => b.onclick = () => { picked[q.id] = Number(b.dataset.o); draw(); });
    const lg = document.getElementById("lang"); if (lg) lg.onclick = () => { nextLang(P, qs); draw(); };
    const sv = document.getElementById("sv"); if (sv) sv.onclick = () => { sv.textContent = toggleSaved(U.uid, q0) ? "Saved (tap to remove)" : "Save question"; };
    const rp = document.getElementById("rp"); if (rp) rp.onclick = () => reportQuestion(U.uid, P, q0, mode);
    const pv = document.getElementById("prev"); if (pv) pv.onclick = () => { cur--; draw(); };
    const cl = document.getElementById("clr"); if (cl) cl.onclick = () => { delete picked[q.id]; draw(); };
    document.getElementById("next").onclick = () => {
      if (!last) { cur++; draw(); return; }
      if (!feedback) {
        const left = qs.filter((x) => picked[x.id] === undefined).length;
        if (left && !confirm(`${left} question(s) are unanswered. Submit anyway?`)) return;
      }
      finish();
    };
  }

  function finish() {
    let correct = 0, wrong = 0;
    qs.forEach((q) => { if (picked[q.id] === undefined) return; if (picked[q.id] === q.answer) correct++; else wrong++; });
    const m = marks ? correct * marks.c - wrong * marks.n : correct;
    const max = marks ? qs.length * marks.c : qs.length;
    const pct = Math.max(0, Math.round((m / max) * 100));
    const review = qs.map((q0, i) => {
      const q = localize(q0, getLang(P, qs));
      const p = picked[q.id], ok = p === q.answer;
      return `<div class="review"><div class="muted small">Q${i + 1} &bull; ${esc(q.subject)} &bull; <b style="color:var(--${p === undefined ? "muted" : ok ? "ok" : "danger"})">${p === undefined ? "Skipped" : ok ? "Correct" : "Wrong"}</b></div>
        <div class="qtext" style="font-size:15px">${esc(q.text)}</div>${figure(q)}
        ${p !== undefined && !ok ? `<div class="small">Your answer: ${esc(q.options[p])}</div>` : ""}
        <div class="small" style="color:var(--ok)">Answer: ${esc(q.options[q.answer])}</div>
        ${q.explanation ? `<div class="small muted">${esc(q.explanation)}</div>` : ""}
        <div class="rowbtns"><button class="mini" data-rsv="${i}">${isSaved(U.uid, q.id) ? "Saved (tap to remove)" : "Save question"}</button><button class="mini" data-rrp="${i}">Report a mistake</button></div></div>`;
    }).join("");
    screen.innerHTML = `${top()}<div class="card" style="text-align:center">
      <div class="ring" style="background:conic-gradient(var(--accent) ${pct * 3.6}deg,#19243f 0)"><div><b>${pct}%</b><span>SCORE</span></div></div>
      <h3>${correct} correct &bull; ${wrong} wrong &bull; ${qs.length - correct - wrong} skipped</h3>
      ${marks ? `<p class="sub">${m} / ${max} marks (+${marks.c} / -${marks.n})</p>` : ""}
      <div id="after"></div></div><div class="card"><h3>Review</h3>${review}</div>`;
    screen.querySelectorAll("[data-rsv]").forEach((b) => b.onclick = () => { b.textContent = toggleSaved(U.uid, qs[Number(b.dataset.rsv)]) ? "Saved (tap to remove)" : "Save question"; });
    screen.querySelectorAll("[data-rrp]").forEach((b) => b.onclick = () => reportQuestion(U.uid, P, qs[Number(b.dataset.rrp)], mode));
    onDone({ correct, wrong, pct, picked, after: document.getElementById("after") });
  }
  draw();
}

// ---------------------------------------------------------------- question bank access
// The bank is stored in chunks (about 250 questions per document) so it can hold thousands of questions.
// A session reads only the 1-3 chunks it needs, which also keeps Firebase reads low.
async function bankIndex() {
  const s = await getDoc(doc(db, "practiceBank", "_index"));
  return s.exists() ? s.data().subjects || {} : {};
}
const readChunk = async (sub, c) => {
  const s = await getDoc(doc(db, "practiceBank", `${sub.slug}_${c}`));
  return s.exists() ? s.data().questions || [] : [];
};
const SEEN_KEY = () => "bharti_seen_" + U.uid;
const loadSeen = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY()) || "[]")); } catch (e) { return new Set(); } };
const saveSeen = (set) => { try { localStorage.setItem(SEEN_KEY(), JSON.stringify([...set].slice(-4000))); } catch (e) { /* ignore */ } };
const eligible = (q) => q.state === "ALL" || q.state === P.state;
// Subjects that exist only for one state (for example Assam GK) are hidden from everyone else
const visibleNames = (index) => Object.keys(index).filter((s) => !index[s].only || index[s].only === P.state);

// random questions of one subject, preferring ones this user has not seen lately
async function pickFromSubject(name, sub, need, seen) {
  const order = shuffle(Array.from({ length: sub.chunks }, (_, i) => i + 1));
  const fresh = [], used = [];
  for (const c of order) {
    const list = shuffle((await readChunk(sub, c)).filter(eligible));
    list.forEach((q) => (seen.has(q.id) ? used : fresh).push({ ...q, subject: name }));
    if (fresh.length >= need) break;
  }
  return [...fresh, ...used].slice(0, need);
}

// ---------------------------------------------------------------- my mistakes (from submitted exams)
const FIXED_KEY = () => "ba_fixed_" + U.uid;
const loadFixed = () => { try { return new Set(JSON.parse(localStorage.getItem(FIXED_KEY()) || "[]")); } catch (e) { return new Set(); } };
const failNote = (n) => (n ? `<p class="muted small">${n} exam(s) could not be loaded. Reload to try again.</p>` : "");

async function mistakes() {
  const { records, failed } = await loadHistory(U.uid);
  function setup() {
    const list = mistakesOf(records, loadFixed());
    const count = {};
    list.forEach((q) => { count[q.subject] = (count[q.subject] || 0) + 1; });
    screen.innerHTML = `${top()}<div class="page-title">My Mistakes</div>${failNote(failed)}` + (list.length
      ? `<div class="card"><p class="sub"><b>${list.length}</b> question(s) you answered wrong in your exams. Answer one correctly here and it leaves this list.</p>
          <div class="chips" id="subj"><button data-s="*" class="on">All (${list.length})</button>${Object.entries(count).map(([s, n]) => `<button data-s="${esc(s)}">${esc(s)} (${n})</button>`).join("")}</div>
          <button class="btn" id="go">Practise up to 20</button></div>`
      : `<div class="card"><h3>${records.length ? "No mistakes left" : "Nothing here yet"}</h3><p class="sub">${records.length ? "Great work! Wrong answers from your next exams will appear here." : "Wrong answers appear here after your exam result is released."}</p><a class="btn" href="dashboard.html">Back to home</a></div>`);
    if (!list.length) return;
    let subj = "*";
    document.getElementById("subj").onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      subj = b.dataset.s;
      screen.querySelectorAll("#subj button").forEach((x) => x.classList.toggle("on", x === b));
    };
    document.getElementById("go").onclick = () => {
      const qs = shuffle(list.filter((q) => subj === "*" || q.subject === subj)).slice(0, 20);
      runQuiz({
        title: "My Mistakes", qs, feedback: true,
        onDone: ({ picked, after }) => {
          const fixed = loadFixed();
          qs.forEach((q) => { if (picked[q.id] === q.answer) fixed.add(fixKey(q)); });
          try { localStorage.setItem(FIXED_KEY(), JSON.stringify([...fixed])); } catch (e) { /* ignore */ }
          after.innerHTML = '<button class="btn" id="again">Back to My Mistakes</button>';
          document.getElementById("again").onclick = setup;
        }
      });
    };
  }
  setup();
}

// ---------------------------------------------------------------- subject-wise progress
async function progress() {
  const { records, failed } = await loadHistory(U.uid);
  const stats = subjectStats(records);
  if (!stats.length) {
    screen.innerHTML = `${top()}<div class="page-title">My progress</div>${failNote(failed)}<div class="card"><p class="sub">Your progress appears here after your first exam result is released.</p><a class="btn" href="dashboard.html">Back to home</a></div>`;
    return;
  }
  const colour = (a) => (a >= 70 ? "var(--ok)" : a >= 40 ? "var(--accent)" : "var(--danger)");
  const total = stats.reduce((a, s) => a + s.total, 0), right = stats.reduce((a, s) => a + s.correct, 0);
  const weak = stats[0], strong = stats[stats.length - 1];
  screen.innerHTML = `${top()}<div class="page-title">My progress</div>${failNote(failed)}
    <div class="grid3"><div class="stat"><b>${Math.round((right / total) * 100)}%</b><span>Overall</span></div>
      <div class="stat"><b style="color:var(--ok)">${right}</b><span>Correct</span></div><div class="stat"><b>${total}</b><span>Questions</span></div></div>
    <div class="card"><h3>Subject-wise</h3>${stats.map((s) => `<div style="margin-top:12px"><div class="row2"><b>${esc(s.subject)}</b><b style="color:${colour(s.accuracy)}">${s.accuracy}%</b></div>
      <div class="bar"><i style="width:${s.accuracy}%;background:${colour(s.accuracy)}"></i></div>
      <div class="muted small">${s.correct} correct &bull; ${s.wrong} wrong &bull; ${s.total - s.correct - s.wrong} skipped</div></div>`).join("")}</div>
    ${stats.length > 1 ? `<div class="card"><p class="sub">Strongest: <b>${esc(strong.subject)}</b>. Needs work: <b>${esc(weak.subject)}</b>.</p>
      <a class="btn" href="practice.html?m=mistakes">Practise my mistakes</a></div>` : ""}`;
}

// ---------------------------------------------------------------- practice by subject
async function practice() {
  const index = await bankIndex();
  const names = visibleNames(index);
  if (!names.length) { screen.innerHTML = top() + '<div class="card">No practice questions are available yet. Please check back soon.</div>'; return; }
  let subj = "*", n = 10;
  function setup() {
    screen.innerHTML = `${top()}<div class="page-title">Practice by subject</div>
      <div class="card"><p class="sub">Pick a subject and the number of questions. You see the right answer and the explanation straight after each question. You get fresh questions every time. Practice does not affect your points.</p>
        <label>Subject</label>
        <div class="chips" id="subj">
          <button data-s="*" class="${subj === "*" ? "on" : ""}">All subjects</button>
          ${names.map((s) => `<button data-s="${esc(s)}" class="${subj === s ? "on" : ""}">${esc(s)}</button>`).join("")}
        </div>
        <label>Number of questions</label>
        <div class="chips" id="cnt">${[10, 20, 30, 50].map((x) => `<button data-n="${x}" class="${n === x ? "on" : ""}">${x}</button>`).join("")}</div>
        <button class="btn" id="go">Start practice</button>
        ${listSaved(U.uid).length ? `<button class="btn ghost" id="svd">Saved questions (${listSaved(U.uid).length})</button>` : ""}</div>`;
    const sd = document.getElementById("svd"); if (sd) sd.onclick = savedScreen;
    document.getElementById("subj").onclick = (e) => { const b = e.target.closest("button"); if (b) { subj = b.dataset.s; setup(); } };
    document.getElementById("cnt").onclick = (e) => { const b = e.target.closest("button"); if (b) { n = Number(b.dataset.n); setup(); } };
    document.getElementById("go").onclick = start;
  }
  function savedScreen() {
    const l = listSaved(U.uid);
    screen.innerHTML = `${top()}<div class="page-title">Saved questions</div>` + (l.map((q, i) => `<div class="card review"><div class="muted small">${esc(q.subject)}</div>
      <div class="qtext" style="font-size:15px">${esc(q.text)}</div>${figure(q)}
      <div class="small" style="color:var(--ok)">Answer: ${esc(q.options[q.answer])}</div>
      ${q.explanation ? `<div class="small muted">${esc(q.explanation)}</div>` : ""}
      <div class="rowbtns"><button class="mini" data-rm="${i}">Remove</button></div></div>`).join("") || '<div class="card muted">No saved questions.</div>') +
      '<button class="btn ghost" id="bk">Back</button>';
    screen.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => { toggleSaved(U.uid, l[Number(b.dataset.rm)]); savedScreen(); });
    document.getElementById("bk").onclick = setup;
  }
  async function start() {
    const btn = document.getElementById("go"); btn.disabled = true; btn.textContent = "Preparing questions...";
    try {
      const seen = loadSeen();
      const chosen = subj === "*" ? names : [subj];
      const per = Math.ceil(n / chosen.length);
      const parts = await Promise.all(chosen.map((s) => pickFromSubject(s, index[s], per, seen)));
      const qs = shuffle(parts.flat()).slice(0, n);
      if (!qs.length) { screen.innerHTML = top() + '<div class="card">No questions found for this choice.</div>'; return; }
      qs.forEach((q) => seen.add(q.id)); saveSeen(seen);
      runQuiz({
        title: "Practice", qs, feedback: true,
        onDone: ({ after }) => {
          after.innerHTML = '<button class="btn" id="again">Practice again</button><a class="btn ghost" href="dashboard.html">Back to home</a>';
          document.getElementById("again").onclick = setup;
        }
      });
    } catch (e) { btn.disabled = false; btn.textContent = "Start practice"; alert("Could not load the questions. Please try again."); }
  }
  setup();
}

// ---------------------------------------------------------------- daily quiz + current affairs
// 5 questions picked automatically from the bank. The pick is seeded by the date, so everyone gets the same
// quiz on a given day and it changes every day. A quiz typed by hand for a date (daily/{date}.quiz) wins.
const DAILY_MIX = [["General Awareness", 2], ["Quantitative Aptitude", 1], ["General Intelligence and Reasoning", 1], ["English Comprehension", 1]];
async function autoQuiz(date, index) {
  const names = visibleNames(index).filter((n) => !index[n].only);
  const qs = [];
  for (const [want, k] of DAILY_MIX) {
    const name = index[want] ? want : names[hashStr(date + want) % names.length];
    if (!name) continue;
    const sub = index[name];
    const c = (hashStr(date + "|" + name) % sub.chunks) + 1;
    const r = seededRandom(date + "|" + name + "|q");
    const list = (await readChunk(sub, c)).filter((q) => q.state === "ALL").map((q) => ({ q, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.q);
    list.filter((q) => !qs.some((z) => z.id === q.id)).slice(0, k).forEach((q) => qs.push({ ...q, subject: name }));
  }
  // Users from Assam also get two Assam GK questions in the same daily quiz
  if (isAssam(P) && index["Assam GK"]) {
    const sub = index["Assam GK"], c = (hashStr(date + "|ag") % sub.chunks) + 1, r = seededRandom(date + "|ag|q");
    (await readChunk(sub, c)).filter(eligible).map((q) => ({ q, k: r() })).sort((a, b) => a.k - b.k).slice(0, 2)
      .forEach((x) => qs.push({ ...x.q, subject: "Assam GK" }));
  }
  return qs;
}

// Free users get 5 questions a day from a small fixed set (30 days, then it repeats)
async function freeQuiz(today) {
  const all = await (await fetch("data/free-quiz.json")).json();
  const n = Math.floor(Date.parse(today) / 86400000) % (all.length / 5);
  return all.slice(n * 5, n * 5 + 5);
}

async function daily(premium) {
  const today = istToday();
  const [index, dsnap] = await Promise.all([premium ? bankIndex() : {}, getDoc(doc(db, "daily", today))]);
  const dd = dsnap.exists() ? dsnap.data() : {};
  let qs = (dd.quiz || []).map((q, i) => ({ ...q, id: q.id || "d" + i }));
  if (!qs.length && Object.keys(index).length) qs = await autoQuiz(today, index);
  if (!qs.length && !premium) qs = await freeQuiz(today);
  const facts = (dd.facts || []).map((f) => `<div class="item"><div>${esc(f)}</div></div>`).join("");
  if (!qs.length && !facts) { screen.innerHTML = top() + '<div class="card">Today\'s quiz is not ready yet. Please check back soon.</div>'; return; }
  screen.innerHTML = `${top()}<div class="page-title">Daily quiz</div>
    <div class="muted small" style="margin:-8px 0 12px">Today &bull; ${esc(today)}</div>
    ${facts ? `<div class="card"><span class="chip info">CURRENT AFFAIRS</span><h3 style="margin-top:8px">Today's key points</h3>${facts}</div>` : ""}
    ${qs.length ? `<div class="card"><h3>${qs.length}-question quick quiz</h3><p class="sub">Takes about 3 minutes. Instant answers with explanations. A new quiz every day.</p><button class="btn" id="go">Start quiz</button></div>` : ""}`;
  showAd(screen, SETTINGS, premium);
  const go = document.getElementById("go");
  if (go) go.onclick = () => runQuiz({
    title: "Daily quiz", qs, feedback: true,
    onDone: ({ after }) => { after.innerHTML = '<a class="btn" href="dashboard.html">Back to home</a>'; showAd(after, SETTINGS, premium); }
  });
}

// ---------------------------------------------------------------- free demo exam
async function demo(premium) {
  const snap = await getDoc(doc(db, "demo", "main"));
  const d = snap.exists() ? snap.data() : null;
  if (!d || !(d.questions || []).length) { screen.innerHTML = top() + '<div class="card">The demo exam is not available yet. Please check back soon.</div>'; return; }
  const marks = { c: Number(d.marksCorrect) || 2, n: Number(d.negative) || 0 };
  const qs = shuffle(d.questions).map((q, i) => ({ ...q, id: q.id || "m" + i }));
  screen.innerHTML = `${top()}<div class="card gold"><span class="chip gold">FREE</span>
    <h3 style="margin-top:8px">${esc(d.title || "Demo exam")}</h3>
    <p class="sub">${qs.length} questions &bull; +${marks.c} for correct, -${marks.n} for wrong &bull; Answers are shown at the end, just like the real daily exam.</p>
    <button class="btn" id="go">Start demo</button></div>`;
  document.getElementById("go").onclick = () => runQuiz({
    title: "Demo exam", qs, feedback: false, marks,
    onDone: ({ pct, after }) => {
      after.innerHTML = premium
        ? '<a class="btn" href="dashboard.html">Go to your daily exam</a>'
        : `<div class="cta"><b>${pct >= 40 ? "Good start!" : "Keep practising!"}</b>
            <p class="sub">The full course gives you a new SSC-pattern exam every day for 30 days, unlimited subject practice, a daily quiz and a live ranking${PRICE ? `, all for just ₹${PRICE} (about ₹${Math.max(1, Math.round(PRICE / 30))} a day)` : ""}.</p>
            <a class="btn" href="dashboard.html#account">Unlock all 30 days</a></div>`;
    }
  });
}
