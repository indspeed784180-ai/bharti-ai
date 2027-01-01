import { requireLogin, logout, STATES } from "./auth.js";
import { loadContext } from "./data.js";
import { ensureBoard, ensureScore } from "./grade.js";
import { examStates, trackCtx, dispDay, trackOfDay, TRACKS, tracksFor, isAssam, canStartNow, openAtMs, DAY_MS, rewardStatus, REWARD_TAG, streakInfo, earnedBadges, weekKey } from "./logic.js";
import { getTrack, setTrack } from "./lang.js";
import { freeDay, nextSunday, dayKey, loadUse, loadApply, applySunday, pickFreeExam } from "./free.js";
import { showAd } from "./ads.js";
import { esc, toast, firstName, fmtDate, fmtDateTime, daysLeft, tsMs, copyText } from "./ui.js";
import {
  db, collection, getDocs, query, where, orderBy, limit, addDoc, updateDoc, doc, serverTimestamp, Timestamp
} from "./fb.js";

const $ = (id) => document.getElementById(id);
const view = $("view");
const S = { tab: "home", uid: null, profile: null, premium: false, ctx: null, states: [], board: null,
            friends: null, top: null, payments: null, rankMode: "friends", rankPeriod: "week", topWeek: null, track: "ssc", jobs: null, use: undefined, applied: "" };

requireLogin(async (user, profile) => {
  if (!profile) {
    view.innerHTML = '<div class="card">Your profile could not be found. Please log out and sign up again.<button class="btn" id="lo">Log out</button></div>';
    $("lo").onclick = doLogout;
    return;
  }
  S.uid = user.uid;
  S.profile = profile;
  S.premium = isActive(profile);
  S.track = getTrack(profile, user.uid);
  document.querySelectorAll(".nav button").forEach((b) => {
    b.onclick = () => { S.tab = b.dataset.tab; history.replaceState(null, "", "#" + S.tab); render(); };
  });
  const h = location.hash.replace("#", "");
  if (["home", "exams", "rank", "refer", "account", "jobs"].includes(h)) S.tab = h;
  await refreshAll();
  render();
  loadJobs();
});

function isActive(p) {
  const ms = tsMs(p.expiresAt);
  return p.plan === "active" && ms && ms > Date.now();
}
const expMs = () => tsMs(S.profile.expiresAt);
const TRIAL_DAYS = 3;
const isTrial = () => !!S.profile.trialUsed && S.premium && (expMs() - startMs()) < (TRIAL_DAYS + 0.2) * DAY_MS;
const startMs = () => tsMs(S.profile.startAt);
const examTime = () => S.profile.examTime || "18:00";
const fmtTime = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const refDays = () => { const v = S.ctx.settings.referralDays; return v === undefined || v === "" ? 7 : Math.max(0, Number(v) || 0); };
const planDays = () => Number(S.ctx.settings.planDays) || 30;
const price = () => Number(S.ctx.settings.price) || 0;

async function refreshAll() {
  try {
    S.ctx = await loadContext(S.uid);
    // Submitted but not scored yet (for example the network dropped): score them now
    const unscored = S.ctx.attemptIds.filter((id) => !S.ctx.scores.some((s) => s.id === id));
    if (unscored.length) {
      for (const id of unscored) { try { await ensureScore(S.uid, id); } catch (e) { /* retry next time */ } }
      S.ctx = await loadContext(S.uid);
    }
    S.states = examStates(trackCtx(S.ctx, S.track));
    await loadPayments();
    try { S.use = await loadUse(S.uid); S.applied = await loadApply(S.uid); } catch (e) { S.use = undefined; }
  } catch (e) {
    S.ctx = { metas: [], scores: [], sessions: [], attemptIds: [], settings: {} };
    S.states = [];
    toast("Could not load your data. Check your connection.", "err");
  }
  try { S.board = await ensureBoard(S.uid, S.profile); } catch (e) { S.board = { points: 0, daysPassed: 0, days: {} }; }
  $("pts").textContent = (S.board.points || 0) + " pts";
  $("av").textContent = (S.profile.name || "?").trim().charAt(0).toUpperCase();
}

function render() {
  document.querySelectorAll(".nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === (S.tab === "jobs" ? "home" : S.tab)));
  const fn = { jobs: viewJobs, home: viewHome, exams: viewExams, rank: viewRank, refer: viewRefer, account: viewAccount }[S.tab];
  fn();
  window.scrollTo(0, 0);
}

async function doLogout() { await logout(); location.href = "index.html"; }

// ---------------------------------------------------------------- HOME
function nextAction() {
  const open = S.states.filter((x) => x.meta.openAt && x.status === "ready").sort((a, b) => openAtMs(b.meta) - openAtMs(a.meta))[0];
  const soon = S.states.filter((x) => x.status === "scheduled" && openAtMs(x.meta) - Date.now() < DAY_MS).sort((a, b) => openAtMs(a.meta) - openAtMs(b.meta))[0];
  const st = S.states.find((x) => x.status === "inprogress") || open || soon || S.states.find((x) => !["passed"].includes(x.status));
  if (!S.states.length) return { html: '<p class="sub">No exams have been published for this course yet. Please check back soon.</p>' };
  if (!st) return { html: '<p class="sub">You have cleared every exam published so far. Great work! New exams will appear here.</p>' };
  const m = st.meta;
  const head = `<h3>${esc(m.title)}</h3><p class="sub">Day ${dispDay(m.dayNumber)} &bull; ${qCount(m)} questions &bull; ${m.durationMin} min &bull; Pass mark ${m.passPercent}%</p>`;
  if (!S.premium) return { html: head + '<p class="sub">Subscribe to take this exam.</p><button class="btn" data-go="account">Subscribe now</button>' };
  const go = `exam.html?e=${encodeURIComponent(m.id)}`;
  if (st.status === "inprogress") return { html: head + `<p class="sub">Your exam is in progress.</p><a class="btn" href="${go}">Resume exam</a>` };
  if (st.status === "pending") return { html: head + '<p class="sub">Your result is being prepared.</p>' };
  if (st.status === "wait") {
    const msg = st.reason === "failed" ? "You did not reach the pass mark. You can retry this exam tomorrow." :
      st.reason === "missed" ? "The time for your last attempt ended. You can try again tomorrow." :
      "Today's exam is done. The next exam opens tomorrow.";
    return { html: head + `<p class="sub">${msg}</p>${countdown(true)}` };
  }
  if (st.status === "locked") return { html: head + '<p class="sub">Pass the previous exam to unlock this one.</p>' };
  const label = st.status === "retry" ? "Retry exam" : "Start exam";
  if (st.status === "scheduled") {
    return { html: head + `<p class="sub">This exam starts on <b>${fmtDateTime(openAtMs(m))}</b>. Get ready and all the best!</p>
      <div class="countdown" data-until="${openAtMs(m)}">${left(openAtMs(m))}</div>` };
  }
  if (!openAtMs(m) && !canStartNow(examTime())) {
    return { html: head + `<p class="sub">Your exam time is ${fmtTime(examTime())}. You can change it in Account.</p>${countdown(false)}` };
  }
  return { html: head + `<a class="btn" href="${go}">${label}</a>` };
}

// Live countdown to the next exam time (tomorrow = true when today's exam is already used)
function countdown(tomorrow) {
  const [h, m] = examTime().split(":").map(Number);
  const at = new Date(); at.setDate(at.getDate() + (tomorrow ? 1 : 0)); at.setHours(h, m, 0, 0);
  return `<p class="muted small" style="text-align:center;margin:8px 0 0">Next exam opens in</p><div class="countdown" data-until="${at.getTime()}">${left(at.getTime())}</div>`;
}
function left(until) {
  const s = Math.max(0, Math.floor((until - Date.now()) / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((x) => String(x).padStart(2, "0")).join(":");
}
setInterval(() => {
  const el = document.querySelector("[data-until]");
  if (!el) return;
  const until = Number(el.dataset.until);
  el.textContent = left(until);
  if (Date.now() >= until) { el.removeAttribute("data-until"); refreshAll().then(render); }
}, 1000);

function qCount(m) {
  if (m.paperSize) return m.paperSize;
  const c = m.counts || {};
  return (c.ALL || 0) + (c[S.profile.state] || 0) || m.questionCount || 0;
}

const isReward = (p) => p.utr === REWARD_TAG;

function streakCard() {
  if (!S.premium) return "";
  const st = streakInfo(S.ctx.sessions);
  const msg = st.today ? "You took today's exam. Come back tomorrow to keep it going." : st.current ? "Take today's exam to keep your streak alive." : "Take an exam today to start a new streak.";
  return `<div class="card streak"><div><span class="chip gold">STREAK</span><p class="sub" style="margin:8px 0 0">${msg}</p></div>
    <div style="text-align:right"><b class="n">${st.current}</b><div class="muted small">day${st.current === 1 ? "" : "s"} &bull; best ${st.best}</div></div></div>`;
}

function renewCard() {
  if (!S.premium || isTrial()) return "";
  const d = daysLeft(expMs());
  if (d > 3) return "";
  return `<div class="card warn"><h3>Your plan ends ${d <= 0 ? "today" : "in " + d + " day" + (d === 1 ? "" : "s")}</h3>
    <p class="sub">Renew now so you do not miss a day. Your points, streak and rank stay with you.</p>
    <button class="btn" data-go="account">Renew now</button></div>`;
}

function rewardCard() {
  if ((!S.premium && !expMs()) || isTrial()) return "";
  const r = rewardStatus(S.ctx.scores);
  const claim = (S.payments || []).find((p) => isReward(p) && p.status !== "rejected");
  const pct = Math.min(100, (r.days / r.need) * 100);
  const head = '<span class="chip gold">CHALLENGE</span><h3 style="margin-top:8px">Win your next month free</h3>';
  if (claim && claim.status === "approved") return `<div class="card"><span class="chip ok">REWARD EARNED</span><h3 style="margin-top:8px">Free month unlocked</h3><p class="sub" style="margin-bottom:0">Congratulations! You earned a free month by clearing all ${r.need} exams with a strong average.</p></div>`;
  if (claim) return `<div class="card gold">${head}<p class="sub" style="margin-bottom:0">Your claim has been received. We will verify it and add your free month shortly.</p></div>`;
  if (r.eligible) return `<div class="card gold">${head}<p class="sub">You cleared all ${r.need} exams with an average of ${Math.round(r.avg)}%. Claim your free ${planDays()} days now.</p><button class="btn" id="rwClaim">Claim free month</button></div>`;
  const note = r.days >= r.need
    ? `You cleared all ${r.need} exams, but your average is ${Math.round(r.avg)}%. The challenge needs ${r.minAvg}% or more.`
    : `Clear all ${r.need} daily exams and keep your average at ${r.minAvg}% or more.`;
  return `<div class="card compact"><div class="row2"><b>Free month challenge</b><span class="muted small">${r.days} / ${r.need} cleared</span></div>
    <div class="bar"><i style="width:${pct}%"></i></div><div class="muted small">${note}</div></div>`;
}

// ---------------------------------------------------------------- FREE EXAMS
function freeCard() {
  if (S.premium || S.use === undefined) return "";
  const kind = freeDay(S.profile);
  const last = [...S.ctx.sessions].sort((a, b) => b.startedAt - a.startedAt)[0];
  const lastMeta = last && S.ctx.metas.find((m) => m.id === last.examId);
  const running = last && lastMeta && !S.ctx.attemptIds.includes(last.id) && Date.now() < last.startedAt + lastMeta.durationMin * 60000;
  const sunday = nextSunday(Date.now() + (kind || S.use ? DAY_MS : 0));
  const applied = S.applied === dayKey(sunday);
  const dayName = new Date(sunday).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
  const next = applied ? `<p class="sub">Applied. Your next free exam is on <b>${dayName}</b>, at any time of the day.</p>`
    : `<p class="sub">Next free exam: <b>${dayName}</b>, at any time of the day.</p><button class="btn" id="apply" data-sunday="${sunday}">Apply for Sunday</button>`;
  let body;
  if (running) body = `<p class="sub">Your exam is in progress.</p><a class="btn" href="exam.html?e=${encodeURIComponent(lastMeta.id)}">Resume exam</a>`;
  else if (kind && !S.use) {
    const m = pickFreeExam(S.ctx.metas, S.ctx.sessions, S.track, trackOfDay);
    body = m ? `<div class="t">${esc(m.title)}</div><p class="sub">${kind === "welcome" ? "Welcome! Your first exam is free today." : "It is Sunday. Your free exam is ready."} ${qCount(m)} questions &bull; ${m.durationMin} min.</p>
      <a class="btn" href="exam.html?e=${encodeURIComponent(m.id)}">Start free exam</a>`
      : '<p class="sub">No new exam is available for this course yet. Please check back soon.</p>';
  } else body = next;
  const done = [...S.ctx.sessions].filter((s) => S.ctx.attemptIds.includes(s.id)).sort((a, b) => b.startedAt - a.startedAt)[0];
  const result = done && !running ? `<a class="btn ghost" href="result.html?s=${encodeURIComponent(done.id)}">See my last result</a>` : "";
  return `<div class="card gold"><span class="chip ok">FREE</span><h3 style="margin-top:8px">Free exam every Sunday</h3>${trackBar()}${body}${result}</div>`;
}

function bindFree() {
  const b = $("apply"); if (!b) return;
  b.onclick = async () => {
    b.disabled = true;
    try { S.applied = await applySunday(S.uid, Number(b.dataset.sunday)); toast("Applied. See you on Sunday.", "ok"); render(); }
    catch (e) { toast("Could not apply. Please check your connection and try again.", "err"); b.disabled = false; }
  };
}

// ---------------------------------------------------------------- HOME cards
function jobsCard() {
  const list = openJobs();
  if (!list.length) return `<a class="linkrow" href="#jobs" data-go="jobs"><span>Assam job vacancies</span><span aria-hidden="true">&rsaquo;</span></a>`;
  const fresh = list.some((j) => Date.now() - Number(String(j.id).startsWith("job") ? parseInt(j.id.slice(3), 36) : 0) < 7 * DAY_MS);
  const rows = list.slice(0, 2).map((j) => {
    const n = j.lastDate ? Math.round((Date.parse(j.lastDate) - Date.parse(todayIST())) / DAY_MS) : null;
    return `<div class="jobrow"><b>${esc(j.title)}</b><span class="muted small">${n === null ? "" : n === 0 ? "Last day today" : n + (n === 1 ? " day left" : " days left")}</span></div>`;
  }).join("");
  return `<div class="card job-glow"><div class="row2"><b class="jobhead">Assam job vacancies</b>${fresh ? '<span class="chip bad">NEW</span>' : `<span class="chip ok">${list.length} open</span>`}</div>
    ${rows}<a class="btn" href="#jobs" data-go="jobs">View all vacancies</a></div>`;
}
const importantCard = () => `<a class="card" href="practice.html?m=important" style="display:block;text-decoration:none;color:inherit">
  <span class="chip info">TODAY</span><h3 style="margin-top:8px">${S.premium ? 5 : 3} important questions</h3>
  <p class="sub" style="margin-bottom:0">With answers and explanations in English, Hindi and Assamese. Copy them into your notebook.</p></a>`;

function viewHome() {
  const s = S.ctx.settings;
  let sub;
  if (S.premium) {
    const total = isTrial() ? TRIAL_DAYS : planDays();
    const dayNo = Math.min(total, Math.floor((Date.now() - startMs()) / DAY_MS) + 1);
    const pct = Math.min(100, (dayNo / total) * 100);
    const sk = streakInfo(S.ctx.sessions), stk = sk.current;
    sub = `<div class="card gold strip"><div class="row2"><span class="chip gold">${isTrial() ? "FREE TRIAL" : "PREMIUM"}</span><span class="muted small">Valid till ${fmtDate(expMs())}</span></div>
      <div class="kpis"><div><b>${daysLeft(expMs())}</b><span>Days left</span></div><div><b>${stk}</b><span>Streak &bull; best ${sk.best}</span></div><div><b>${S.board.points || 0}</b><span>Points</span></div></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      ${isTrial() ? `<div class="row2" style="margin-top:10px"><span class="muted small">Day ${dayNo} of ${total} of your free trial</span><button class="btn mini" data-go="account">Subscribe</button></div>` : ""}</div>`;
  } else if (expMs()) {
    const perDay = price() ? Math.max(1, Math.round(price() / planDays())) : 0;
    sub = `<div class="card warn"><h3>${S.profile.trialUsed && (expMs() - startMs()) < (TRIAL_DAYS + 0.2) * DAY_MS ? "Your free trial ended on " : "Your premium expired on "}${fmtDate(expMs())}</h3>
      <p class="sub">Your ${S.board.points || 0} points and rank are safe. Renew${price() ? ` for ₹${price()}${perDay ? ` (about ₹${perDay} a day)` : ""}` : ""} and carry on from where you stopped.</p>
      <ul class="perks"><li>Daily SSC exam and your streak of cleared days</li><li>Unlimited subject practice</li><li>Daily quiz and current affairs</li></ul>
      <button class="btn" data-go="account">Renew now</button></div>
      <a class="card" href="practice.html?m=demo" style="display:block;text-decoration:none;color:inherit"><span class="chip ok">FREE</span>
      <h3 style="margin-top:8px">Take the free demo exam</h3>
      <p class="sub" style="margin-bottom:0">Keep your practice going with a quick 10-question test.</p></a>`;
  } else {
    const perDay = price() ? Math.max(1, Math.round(price() / planDays())) : 0;
    sub = `<div class="card gold"><span class="chip gold">GET STARTED</span>
      <h3 style="margin-top:8px">Unlock your daily SSC exam</h3>
      <p class="sub">A new exam every day for ${planDays()} days${price() ? ` for just ₹${price()}${perDay ? ` (about ₹${perDay} a day)` : ""}` : ""}.</p>
      <ul class="perks"><li>${planDays()} SSC-pattern exams, a different paper for every user</li><li>Unlimited practice by subject with instant answers</li><li>Daily quiz and current affairs</li><li>Live ranking, and points you earn with friends</li></ul>
      <button class="btn" data-go="account">Subscribe now</button></div>
      <a class="card" href="practice.html?m=demo" style="display:block;text-decoration:none;color:inherit"><span class="chip ok">FREE</span>
      <h3 style="margin-top:8px">Try a free demo exam</h3>
      <p class="sub" style="margin-bottom:0">10 questions in the real exam style. See your score and the explanations in 5 minutes.</p></a>`;
  }
  const IC = {
    book: '<svg viewBox="0 0 24 24"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M9 8h6"/></svg>',
    bolt: '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
    redo: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 3-6.2M4 4v5h5"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 20V4M4 20h16M9 16v-5M13 16V8M17 16v-7"/></svg>'
  };
  const lock = S.premium ? "" : '<span class="chip gold lk">LOCKED</span>';
  const zone = `<div class="muted small eyebrow" style="margin:6px 0 8px">PRACTICE</div>
    <div class="tiles">
      <a class="tile" href="${S.premium ? "practice.html?m=practice" : "#"}" ${S.premium ? "" : 'data-go="account"'}>${lock}<div class="ic">${IC.book}</div><b>Practice</b><span>Any subject</span></a>
      <a class="tile" href="practice.html?m=daily"><div class="ic">${IC.bolt}</div><b>Daily quiz</b><span>5 questions a day</span></a>
      <a class="tile" href="${S.premium ? "practice.html?m=mistakes" : "#"}" ${S.premium ? "" : 'data-go="account"'}>${lock}<div class="ic">${IC.redo}</div><b>My Mistakes</b><span>Fix wrong answers</span></a>
      <a class="tile" href="${S.premium ? "practice.html?m=progress" : "#"}" ${S.premium ? "" : 'data-go="account"'}>${lock}<div class="ic">${IC.chart}</div><b>My progress</b><span>Subject-wise</span></a>
    </div>`;
  const best = S.ctx.scores.reduce((a, b) => Math.max(a, b.percent || 0), 0);
  const recent = [...S.ctx.scores].sort((a, b) => (b.gradedAt || 0) - (a.gradedAt || 0)).slice(0, 3);
  const exam = S.premium ? `<div class="card main"><div class="muted small eyebrow">TODAY'S EXAM</div>${trackBar()}${nextAction().html}</div>` : freeCard();
  view.innerHTML = `
    <div class="page-title">Hello, ${esc(firstName(S.profile.name))}</div>
    ${s.announcement ? `<div class="card"><span class="chip info">NOTICE</span><p style="margin:8px 0 0">${esc(s.announcement)}</p></div>` : ""}
    ${jobsCard()}
    ${exam}
    ${importantCard()}
    ${sub}
    ${renewCard()}
    ${zone}
    ${rewardCard()}
    ${S.premium ? "" : streakCard()}
    ${recent.length ? `<div class="card"><h3>Recent results</h3>${recent.map((r) => `
      <a class="item" style="text-decoration:none;color:inherit" href="result.html?s=${encodeURIComponent(r.id)}">
        <div><div class="t">${trackOfDay(r.dayNumber) === "ssc" ? "" : TRACKS[trackOfDay(r.dayNumber)].name + " &bull; "}Day ${dispDay(r.dayNumber)} &bull; Attempt ${r.attemptNo}</div><div class="s">${r.correct} correct &bull; ${r.wrong} wrong &bull; ${r.skipped} skipped</div></div>
        <span class="chip ${r.passed ? "ok" : "bad"}">${Math.round(r.percent)}% ${r.passed ? "Passed" : "Failed"}</span></a>`).join("")}</div>` : ""}
    ${s.channelUrl ? `<a class="linkrow" target="_blank" rel="noopener" href="${esc(s.channelUrl)}"><span>Join our WhatsApp channel for exam alerts</span><span aria-hidden="true">&rsaquo;</span></a>` : ""}`;
  bindGo(); bindTrack();
  if ($("rwClaim")) $("rwClaim").onclick = claimReward;
  bindFree();
}

// Course switcher. Only users from Assam see it (everyone else just has the SSC course).
function trackBar() {
  if (!isAssam(S.profile)) return "";
  return `<div class="seg" id="trk">${tracksFor(S.profile).map((t) => `<button data-t="${t}" class="${S.track === t ? "on" : ""}">${esc(TRACKS[t].name)}</button>`).join("")}</div>`;
}
function bindTrack() {
  const el = $("trk"); if (!el) return;
  el.onclick = (e) => {
    const b = e.target.closest("button[data-t]"); if (!b || b.dataset.t === S.track) return;
    S.track = b.dataset.t; setTrack(S.uid, S.track);
    S.states = examStates(trackCtx(S.ctx, S.track));
    render();
  };
}

function bindGo() {
  view.querySelectorAll("[data-go]").forEach((b) => {
    b.onclick = (e) => { e.preventDefault(); S.tab = b.dataset.go; history.replaceState(null, "", "#" + S.tab); render(); };
  });
}

// ---------------------------------------------------------------- JOBS
// Vacancies are added by the admin. A job stays visible until the end of its last date (India time).
async function loadJobs() {
  try {
    S.jobs = (await getDocs(collection(db, "jobs"))).docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) { S.jobs = false; }
  if (S.tab === "home" || S.tab === "jobs") render();
}
const todayIST = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const openJobs = () => (S.jobs || []).filter((j) => !j.lastDate || j.lastDate >= todayIST())
  .sort((a, b) => (a.lastDate || "9999").localeCompare(b.lastDate || "9999"));
const webUrl = (u) => /^https?:\/\//i.test(u || "");

function jobCard(j) {
  const n = j.lastDate ? Math.round((Date.parse(j.lastDate) - Date.parse(todayIST())) / DAY_MS) : null;
  const chip = n === null ? "" : `<span class="chip ${n <= 3 ? "bad" : "ok"}">${n === 0 ? "Last day today" : n === 1 ? "1 day left" : n + " days left"}</span>`;
  const row = (k, v) => v ? `<div class="sub" style="margin:2px 0">${k}: <b>${esc(v)}</b></div>` : "";
  return `<div class="card">${chip}<h3 style="margin-top:8px">${esc(j.title)}</h3>
    ${row("Department", j.org)}${row("Posts", j.posts)}${row("Qualification", j.qualification)}${row("Age", j.age)}
    ${row("Last date", j.lastDate ? fmtDate(Date.parse(j.lastDate)) : "")}
    ${webUrl(j.applyUrl) ? `<a class="btn" target="_blank" rel="noopener" href="${esc(j.applyUrl)}">Apply on official website</a>` : ""}
    ${webUrl(j.noticeUrl) ? `<a class="linkrow" style="margin:10px 0 0" target="_blank" rel="noopener" href="${esc(j.noticeUrl)}"><span>Read the official notification</span><span aria-hidden="true">&rsaquo;</span></a>` : ""}</div>`;
}

function viewJobs() {
  const list = openJobs();
  view.innerHTML = `<div class="page-title">Assam job vacancies</div>
    <p class="sub">Bharti AI is not a government website. Always read the official notification before you apply or pay any fee.</p>
    ${S.jobs === null ? '<div class="card skel" aria-label="Loading"><i></i><i></i><i></i></div>'
      : S.jobs === false ? '<div class="card"><p class="sub">Could not load the vacancies. Check your connection and try again.</p></div>'
      : list.map(jobCard).join("") || '<div class="card"><p class="sub">No open vacancies right now. Please check again soon.</p></div>'}`;
  if (list.length) showAd(view, S.ctx.settings, S.premium);
}

// ---------------------------------------------------------------- EXAMS
function viewExams() {
  if (!S.states.length) {
    view.innerHTML = '<div class="page-title">Exams</div>' + trackBar() + '<div class="card muted">No exams have been published for this course yet.</div>';
    bindTrack();
    return;
  }
  const banner = S.premium ? "" : `<div class="card warn"><h3>Daily exams need a subscription</h3><p class="sub">Your free Sunday exam is on the Home tab. Subscribe for a new exam every day.</p><button class="btn" data-go="account">Subscribe now</button></div>`;
  const cards = S.states.map((st) => {
    const m = st.meta;
    const mine = S.ctx.scores.filter((x) => x.examId === m.id).sort((a, b) => b.attemptNo - a.attemptNo);
    const latest = mine[0];
    const best = mine.reduce((a, b) => Math.max(a, b.percent || 0), 0);
    const map = {
      passed: ["ok", "Passed"], ready: ["gold", "Ready"], retry: ["gold", "Retry"], wait: ["info", "Tomorrow"],
      inprogress: ["info", "In progress"], pending: ["info", "Result pending"], locked: ["", "Locked"], scheduled: ["info", "Scheduled"]
    };
    let [cls, label] = map[st.status];
    if (!S.premium && (st.status === "retry" || st.status === "wait")) [cls, label] = ["info", "Taken"];
    let action = "";
    if (S.premium && (st.status === "ready" || st.status === "retry" || st.status === "inprogress")) {
      action = `<a class="btn sm" style="margin-top:10px" href="exam.html?e=${encodeURIComponent(m.id)}">${st.status === "inprogress" ? "Resume" : st.status === "retry" ? "Retry" : "Start"}</a>`;
    }
    const res = latest ? ` <a class="btn sm ghost" style="margin-top:10px" href="result.html?s=${encodeURIComponent(latest.id)}">View result</a>` : "";
    return `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center">
      <h3 style="margin:0">Day ${dispDay(m.dayNumber)}</h3><span class="chip ${cls}">${label}</span></div>
      <p class="sub" style="margin:6px 0 0">${esc(m.title)}</p>
      ${st.status === "scheduled" ? `<p class="sub" style="margin:6px 0">Starts on <b>${fmtDateTime(openAtMs(m))}</b></p>` : ""}
      <div class="muted small">${qCount(m)} questions &bull; ${m.durationMin} min${mine.length ? ` &bull; Best ${Math.round(best)}% &bull; ${mine.length} attempt${mine.length > 1 ? "s" : ""}` : ""}</div>
      ${action}${res}</div>`;
  }).join("");
  view.innerHTML = `<div class="page-title">Your exams</div>${trackBar()}${banner}${cards}`;
  bindGo(); bindTrack();
}

// ---------------------------------------------------------------- RANKING
async function loadRank() {
  try {
    const [f, t, w] = await Promise.all([
      getDocs(query(collection(db, "board"), where("referrerUid", "==", S.uid))),
      getDocs(query(collection(db, "board"), orderBy("points", "desc"), limit(20))),
      getDocs(query(collection(db, "board"), orderBy("wkPoints", "desc"), limit(50)))
    ]);
    S.friends = f.docs.map((d) => ({ id: d.id, ...d.data() }));
    S.top = t.docs.map((d) => ({ id: d.id, ...d.data() }));
    S.topWeek = w.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    S.friends = S.friends || []; S.top = S.top || []; S.topWeek = S.topWeek || [];
    toast("Could not load the ranking.", "err");
  }
}

async function viewRank() {
  view.innerHTML = '<div class="page-title">Ranking</div><div class="card skel" aria-label="Loading"><i></i><i></i><i></i></div>';
  if (!S.top) await loadRank();
  if (S.tab !== "rank") return;
  const WK = weekKey(), week = S.rankPeriod === "week";
  const pv = (r) => (week ? (r.wk === WK ? r.wkPoints || 0 : 0) : r.points || 0);
  const me = { id: S.uid, name: firstName(S.profile.name), state: S.profile.state, points: S.board.points || 0, daysPassed: S.board.daysPassed || 0, wk: S.board.wk, wkPoints: S.board.wkPoints };
  let rows;
  if (S.rankMode === "friends") {
    rows = [...S.friends.filter((f) => f.id !== S.uid), me];
  } else {
    rows = [...(week ? S.topWeek.filter((r) => r.wk === WK && r.id !== S.uid).slice(0, 20) : S.top.filter((r) => r.id !== S.uid)), me];
  }
  rows.sort((a, b) => pv(b) - pv(a));
  const myPos = rows.findIndex((r) => r.id === S.uid) + 1;
  const body = rows.map((r, i) => `<div class="item ${r.id === S.uid ? "me" : ""}">
      <div style="display:flex;align-items:center;gap:8px"><span class="rank">${i + 1}</span>
      <div><div class="t">${esc(r.name)}${r.id === S.uid ? " (You)" : ""}</div><div class="s">${esc(r.state || "")} &bull; ${r.daysPassed || 0} days cleared</div></div></div>
      <b>${pv(r)}</b></div>`).join("");
  const empty = S.rankMode === "friends" && !S.friends.length ?
    '<p class="sub" style="margin-top:10px">No friends have joined yet. Share your referral code from the Refer tab.</p>' : "";
  view.innerHTML = `<div class="page-title">Ranking</div>
    <div class="tabs"><button class="tab ${week ? "active" : ""}" data-p="week">This week</button>
    <button class="tab ${!week ? "active" : ""}" data-p="all">All time</button></div>
    <div class="tabs" style="margin-top:8px"><button class="tab ${S.rankMode === "friends" ? "active" : ""}" data-m="friends">My friends</button>
    <button class="tab ${S.rankMode === "all" ? "active" : ""}" data-m="all">Top 20</button></div>
    <div class="card">${body}${empty}</div>
    <p class="muted small">${week ? "Weekly points reset every Monday." : "Points = marks scored + 20 bonus for every day you pass."}${S.rankMode === "all" && !S.top.some((r) => r.id === S.uid) && !week ? "" : ""}</p>`;
  view.querySelectorAll("[data-m]").forEach((b) => { b.onclick = () => { S.rankMode = b.dataset.m; viewRank(); }; });
  view.querySelectorAll("[data-p]").forEach((b) => { b.onclick = () => { S.rankPeriod = b.dataset.p; viewRank(); }; });
}

// ---------------------------------------------------------------- REFER
async function viewRefer() {
  view.innerHTML = '<div class="page-title">Refer friends</div><div class="card skel" aria-label="Loading"><i></i><i></i><i></i></div>';
  if (!S.friends) await loadRank();
  if (S.tab !== "refer") return;
  const code = S.profile.referralCode || "";
  const link = new URL("index.html?ref=" + code, location.href).href;
  const text = `Join me on Bharti AI for daily SSC mock exams. Use my code ${code} to sign up: ${link}`;
  const list = S.friends.map((f) => {
    const days = Object.keys(f.days || {}).sort((a, b) => a - b)
      .map((d) => `<span class="chip" style="margin:2px">Day ${d}: ${f.days[d]}</span>`).join("");
    return `<div class="item" style="align-items:flex-start"><div><div class="t">${esc(f.name)}</div>
      <div class="s">${esc(f.state || "")} &bull; ${f.daysPassed || 0} days cleared</div>
      <div style="margin-top:6px">${days || '<span class="muted small">No exam taken yet</span>'}</div></div><b>${f.points || 0}</b></div>`;
  }).join("");
  view.innerHTML = `<div class="page-title">Refer friends</div>
    ${refDays() ? `<div class="card"><span class="chip ok">REWARD</span><h3 style="margin-top:8px">Get ${refDays()} free days</h3><p class="sub" style="margin-bottom:0">When a friend you referred subscribes, ${refDays()} days are added to your plan.</p></div>` : ""}
    <div class="card gold"><h3>Your referral code</h3>
      <div class="copybox"><b>${esc(code)}</b><button class="btn sm" id="cp">Copy</button></div>
      <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">Share on WhatsApp</a>
      <button class="btn ghost" id="cl">Copy invite link</button></div>
    <div class="card"><h3>Friends who joined (${S.friends.length})</h3>
      ${list || '<p class="sub">When your friends sign up with your code, their daily points will show up here.</p>'}</div>`;
  $("cp").onclick = () => copyText(code);
  $("cl").onclick = () => copyText(link);
}

// ---------------------------------------------------------------- ACCOUNT
async function loadPayments() {
  try {
    const snap = await getDocs(query(collection(db, "payments"), where("uid", "==", S.uid)));
    S.payments = snap.docs.map((d) => ({ id: d.id, ...d.data(), at: tsMs(d.data().createdAt) || Date.now() }))
      .sort((a, b) => b.at - a.at);
  } catch (e) { S.payments = []; }
}

async function viewAccount() {
  view.innerHTML = '<div class="page-title">Account</div><div class="card skel" aria-label="Loading"><i></i><i></i><i></i></div>';
  if (!S.payments) await loadPayments();
  if (S.tab !== "account") return;
  const s = S.ctx.settings;
  const pending = S.payments.find((p) => p.status === "pending" && !isReward(p));
  const upi = s.upiId ? `upi://pay?pa=${encodeURIComponent(s.upiId)}&pn=${encodeURIComponent(s.payeeName || "Bharti AI")}&am=${price()}&cu=INR&tn=${encodeURIComponent("Bharti AI subscription")}` : "";

  let sub;
  if (pending) {
    sub = `<div class="card"><h3>Payment under review</h3><p class="sub">We received your payment details (reference ${esc(pending.utr)}). Your plan will be activated soon after verification.</p></div>`;
  } else if (!price() || !s.upiId) {
    sub = '<div class="card"><h3>Subscription</h3><p class="sub">Payments are not available right now. Please contact support.</p></div>';
  } else {
    sub = `<div class="card gold"><h3>${S.premium ? "Renew" : "Subscribe"} - ₹${price()} for ${planDays()} days</h3>
      <ol class="steps"><li>Pay ₹${price()} using UPI.</li><li>Enter the transaction ID (UTR) below.</li><li>We verify and activate your plan.</li></ol>
      <a class="btn" href="${upi}">Pay ₹${price()} with UPI app</a>
      <div class="copybox" style="margin-top:10px"><span>${esc(s.upiId)}</span><button class="btn sm ghost" id="cu">Copy UPI ID</button></div>
      <label for="utr">Transaction ID (UTR)</label>
      <input id="utr" maxlength="30" placeholder="e.g. 412345678901" autocomplete="off">
      <button class="btn" id="paySend">I have paid</button></div>`;
  }

  const payHist = S.payments.length ? `<div class="card"><h3>Payment history</h3>${S.payments.map((p) => `
    <div class="item"><div><div class="t">${isReward(p) ? "Free month reward claim" : `₹${p.amount} &bull; ${esc(p.utr)}`}</div><div class="s">${fmtDateTime(p.at)}</div></div>
    <span class="chip ${p.status === "approved" ? "ok" : p.status === "rejected" ? "bad" : "info"}">${p.status}</span></div>`).join("")}</div>` : "";

  const support = (s.whatsapp || s.supportEmail || s.channelUrl) ? `<div class="card"><h3>Support and community</h3>
    ${s.channelUrl ? `<a class="btn" target="_blank" rel="noopener" href="${esc(s.channelUrl)}">Join our WhatsApp channel</a>` : ""}
    ${s.whatsapp ? `<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(s.whatsapp)}">Chat on WhatsApp</a>` : ""}
    ${s.supportEmail ? `<a class="btn ghost" href="mailto:${esc(s.supportEmail)}">Email support</a>` : ""}</div>` : "";

  view.innerHTML = `<div class="page-title">Account</div>
    <div class="card"><h3>${esc(S.profile.name)}</h3><div class="muted small">+91 ${esc(S.profile.phone)}</div>
      <div style="margin-top:8px">${S.premium ? `<span class="chip ok">Premium until ${fmtDate(expMs())}</span>` : '<span class="chip bad">No active plan</span>'}</div></div>
    ${progressCard()}
    ${sub}${payHist}
    <div class="card"><h3>Profile and exam time</h3>
      <label for="pName">Name</label><input id="pName" maxlength="60" value="${esc(S.profile.name)}">
      <label for="pState">State</label><select id="pState">${STATES.map((x) => `<option ${x === S.profile.state ? "selected" : ""}>${x}</option>`).join("")}</select>
      <label for="pTime">Daily exam time</label><input id="pTime" type="time" value="${esc(examTime())}">
      <div class="hint">Your daily exam opens at this time. Each exam stays open for its full duration once you start it.</div>
      <button class="btn" id="saveP">Save changes</button></div>
    ${appCard()}
    ${support}
    <button class="btn ghost" id="lo">Log out</button>
    <div class="foot"><a href="privacy.html">Privacy Policy</a>&bull;<a href="terms.html">Terms of Use</a>&bull;<a href="help.html">Help and FAQ</a></div>`;

  $("lo").onclick = doLogout;
  $("saveP").onclick = saveProfile;
  if ($("cu")) $("cu").onclick = () => copyText(s.upiId);
  if ($("paySend")) $("paySend").onclick = submitPayment;
  bindAppCard();
}

function progressCard() {
  const st = streakInfo(S.ctx.sessions), bd = earnedBadges({ scores: S.ctx.scores, sessions: S.ctx.sessions });
  const best = S.ctx.scores.reduce((a, b) => Math.max(a, b.percent || 0), 0);
  return `<div class="card"><h3>Your progress</h3>
    <div class="grid3" style="margin-top:10px">
      <div class="stat"><b>${S.board.points || 0}</b><span>Points</span></div>
      <div class="stat"><b>${S.board.daysPassed || 0}</b><span>Days cleared</span></div>
      <div class="stat"><b>${st.current}</b><span>Day streak</span></div></div>
    <p class="muted small" style="margin:10px 0 0">Best score ${best ? Math.round(best) + "%" : "-"} &bull; Best streak ${st.best} &bull; Badges ${bd.filter((b) => b.on).length} of ${bd.length}</p>
    <div class="badges">${bd.map((b) => `<div class="badge ${b.on ? "on" : ""}"><i>${b.icon}</i>${esc(b.name)}</div>`).join("")}</div></div>`;
}

function appCard() {
  const theme = (() => { try { return localStorage.getItem("bharti_theme") || "dark"; } catch (e) { return "dark"; } })();
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const inst = window.__bi ? '<button class="btn" id="instGo" style="margin-top:10px">Install the app</button>'
    : `<p class="sub" style="margin:10px 0 0">${ios ? "To install: tap the Share button in Safari, then Add to Home Screen." : "To install: open the browser menu and choose Install app or Add to Home screen."}</p>`;
  return `<div class="card"><h3>App and display</h3>
    <label>Theme</label><div class="seg"><button data-th="dark" class="${theme === "dark" ? "on" : ""}">Dark</button><button data-th="light" class="${theme === "light" ? "on" : ""}">Light</button></div>${inst}</div>`;
}
function bindAppCard() {
  view.querySelectorAll("[data-th]").forEach((b) => b.onclick = () => {
    try { localStorage.setItem("bharti_theme", b.dataset.th); } catch (e) { /* ignore */ }
    document.documentElement.setAttribute("data-theme", b.dataset.th);
    view.querySelectorAll("[data-th]").forEach((x) => x.classList.toggle("on", x === b));
  });
  if ($("instGo")) $("instGo").onclick = async () => { try { window.__bi.prompt(); await window.__bi.userChoice; } catch (e) { /* ignore */ } };
}

async function saveProfile() {
  const name = $("pName").value.trim();
  const state = $("pState").value;
  const t = $("pTime").value || "18:00";
  if (name.length < 2) { toast("Please enter your name.", "err"); return; }
  try {
    await updateDoc(doc(db, "users", S.uid), { name, state, examTime: t });
    try { await updateDoc(doc(db, "board", S.uid), { name: firstName(name), state }); } catch (e) { /* ignore */ }
    S.profile = { ...S.profile, name, state, examTime: t };
    toast("Saved", "ok");
    render();
  } catch (e) { toast("Could not save. Please try again.", "err"); }
}

async function submitPayment() {
  const utr = $("utr").value.trim();
  if (!/^[A-Za-z0-9]{6,30}$/.test(utr)) { toast("Enter a valid transaction ID (6-30 letters or digits).", "err"); return; }
  const btn = $("paySend"); btn.disabled = true;
  try {
    await addDoc(collection(db, "payments"), {
      uid: S.uid, name: S.profile.name, phone: S.profile.phone,
      amount: price(), utr, status: "pending", createdAt: serverTimestamp()
    });
    S.payments = null;
    toast("Submitted. We will activate your plan soon.", "ok");
    viewAccount();
  } catch (e) { toast("Could not submit. Please try again.", "err"); btn.disabled = false; }
}
