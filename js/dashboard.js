import { requireLogin, logout, STATES } from "./auth.js";
import { loadContext } from "./data.js";
import { ensureBoard, ensureScore } from "./grade.js";
import { examStates, canStartNow, DAY_MS } from "./logic.js";
import { esc, toast, firstName, fmtDate, fmtDateTime, daysLeft, tsMs, copyText } from "./ui.js";
import {
  db, collection, getDocs, query, where, orderBy, limit, addDoc, updateDoc, doc, serverTimestamp
} from "./fb.js";

const $ = (id) => document.getElementById(id);
const view = $("view");
const S = { tab: "home", uid: null, profile: null, premium: false, ctx: null, states: [], board: null,
            friends: null, top: null, payments: null, rankMode: "friends" };

requireLogin(async (user, profile) => {
  if (!profile) {
    view.innerHTML = '<div class="card">Your profile could not be found. Please log out and sign up again.<button class="btn" id="lo">Log out</button></div>';
    $("lo").onclick = doLogout;
    return;
  }
  S.uid = user.uid;
  S.profile = profile;
  S.premium = isActive(profile);
  document.querySelectorAll(".nav button").forEach((b) => {
    b.onclick = () => { S.tab = b.dataset.tab; history.replaceState(null, "", "#" + S.tab); render(); };
  });
  const h = location.hash.replace("#", "");
  if (["home", "exams", "rank", "refer", "account"].includes(h)) S.tab = h;
  await refreshAll();
  render();
});

function isActive(p) {
  const ms = tsMs(p.expiresAt);
  return p.plan === "active" && ms && ms > Date.now();
}
const expMs = () => tsMs(S.profile.expiresAt);
const startMs = () => tsMs(S.profile.startAt);
const examTime = () => S.profile.examTime || "18:00";
const fmtTime = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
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
    S.states = examStates(S.ctx);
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
  document.querySelectorAll(".nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === S.tab));
  const fn = { home: viewHome, exams: viewExams, rank: viewRank, refer: viewRefer, account: viewAccount }[S.tab];
  fn();
  window.scrollTo(0, 0);
}

async function doLogout() { await logout(); location.href = "index.html"; }

// ---------------------------------------------------------------- HOME
function nextAction() {
  const st = S.states.find((x) => !["passed"].includes(x.status));
  if (!S.ctx.metas.length) return { html: '<p class="sub">No exams have been published yet. Please check back soon.</p>' };
  if (!st) return { html: '<p class="sub">You have cleared every exam published so far. Great work! New exams will appear here.</p>' };
  const m = st.meta;
  const head = `<h3>Day ${m.dayNumber}: ${esc(m.title)}</h3><p class="sub">${qCount(m)} questions &bull; ${m.durationMin} min &bull; Pass mark ${m.passPercent}%</p>`;
  if (!S.premium) return { html: head + '<p class="sub">Subscribe to take this exam.</p><button class="btn" data-go="account">Subscribe now</button>' };
  const go = `exam.html?e=${encodeURIComponent(m.id)}`;
  if (st.status === "inprogress") return { html: head + `<p class="sub">Your exam is in progress.</p><a class="btn" href="${go}">Resume exam</a>` };
  if (st.status === "pending") return { html: head + '<p class="sub">Your result is being prepared.</p>' };
  if (st.status === "wait") {
    const msg = st.reason === "failed" ? "You did not reach the pass mark. You can retry this exam tomorrow." :
      st.reason === "missed" ? "The time for your last attempt ended. You can try again tomorrow." :
      "Today's exam is done. The next exam opens tomorrow.";
    return { html: head + `<p class="sub">${msg}</p><button class="btn" disabled>Opens tomorrow at ${fmtTime(examTime())}</button>` };
  }
  if (st.status === "locked") return { html: head + '<p class="sub">Pass the previous exam to unlock this one.</p>' };
  const label = st.status === "retry" ? "Retry exam" : "Start exam";
  if (!canStartNow(examTime())) {
    return { html: head + `<p class="sub">Your exam time is ${fmtTime(examTime())}. You can change it in Account.</p><button class="btn" disabled>Opens at ${fmtTime(examTime())}</button>` };
  }
  return { html: head + `<a class="btn" href="${go}">${label}</a>` };
}

function qCount(m) {
  if (m.paperSize) return m.paperSize;
  const c = m.counts || {};
  return (c.ALL || 0) + (c[S.profile.state] || 0) || m.questionCount || 0;
}

function viewHome() {
  const s = S.ctx.settings;
  let sub;
  if (S.premium) {
    const dayNo = Math.min(planDays(), Math.floor((Date.now() - startMs()) / DAY_MS) + 1);
    const pct = Math.min(100, (dayNo / planDays()) * 100);
    sub = `<div class="card gold"><span class="chip gold">PREMIUM</span>
      <h3 style="margin-top:8px">${daysLeft(expMs())} days left</h3>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="muted small">Day ${dayNo} of ${planDays()} &bull; Valid till ${fmtDate(expMs())}</div></div>`;
  } else if (expMs()) {
    const perDay = price() ? Math.max(1, Math.round(price() / planDays())) : 0;
    sub = `<div class="card warn"><h3>Your premium expired on ${fmtDate(expMs())}</h3>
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
    bolt: '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>'
  };
  const lock = S.premium ? "" : '<span class="chip gold lk">LOCKED</span>';
  const zone = `<div class="muted small" style="margin:2px 0 8px;letter-spacing:.06em">PRACTICE ZONE</div>
    <div class="tiles">
      <a class="tile" href="${S.premium ? "practice.html?m=practice" : "#"}" ${S.premium ? "" : 'data-go="account"'}>${lock}<div class="ic">${IC.book}</div><b>Practice</b><span>Any subject, instant answers</span></a>
      <a class="tile" href="${S.premium ? "practice.html?m=daily" : "#"}" ${S.premium ? "" : 'data-go="account"'}>${lock}<div class="ic">${IC.bolt}</div><b>Daily quiz</b><span>5 questions and current affairs</span></a>
    </div>`;
  const best = S.ctx.scores.reduce((a, b) => Math.max(a, b.percent || 0), 0);
  const recent = [...S.ctx.scores].sort((a, b) => (b.gradedAt || 0) - (a.gradedAt || 0)).slice(0, 3);
  view.innerHTML = `
    <div class="page-title">Hello, ${esc(firstName(S.profile.name))} 👋</div>
    ${s.announcement ? `<div class="card"><span class="chip info">NOTICE</span><p style="margin:8px 0 0">${esc(s.announcement)}</p></div>` : ""}
    ${sub}
    <div class="card"><div class="muted small" style="margin-bottom:6px">${S.premium ? "NEXT EXAM" : "EXAMS"}</div>${nextAction().html}</div>
    ${zone}
    <div class="grid3">
      <div class="stat"><b>${S.board.points || 0}</b><span>Points</span></div>
      <div class="stat"><b>${S.board.daysPassed || 0}</b><span>Days cleared</span></div>
      <div class="stat"><b>${best ? Math.round(best) + "%" : "-"}</b><span>Best score</span></div>
    </div>
    ${recent.length ? `<div class="card"><h3>Recent results</h3>${recent.map((r) => `
      <a class="item" style="text-decoration:none;color:inherit" href="result.html?s=${encodeURIComponent(r.id)}">
        <div><div class="t">Day ${r.dayNumber} &bull; Attempt ${r.attemptNo}</div><div class="s">${r.correct} correct &bull; ${r.wrong} wrong &bull; ${r.skipped} skipped</div></div>
        <span class="chip ${r.passed ? "ok" : "bad"}">${Math.round(r.percent)}% ${r.passed ? "Passed" : "Failed"}</span></a>`).join("")}</div>` : ""}`;
  bindGo();
}

function bindGo() {
  view.querySelectorAll("[data-go]").forEach((b) => {
    b.onclick = (e) => { e.preventDefault(); S.tab = b.dataset.go; history.replaceState(null, "", "#" + S.tab); render(); };
  });
}

// ---------------------------------------------------------------- EXAMS
function viewExams() {
  if (!S.states.length) {
    view.innerHTML = '<div class="page-title">Exams</div><div class="card muted">No exams have been published yet.</div>';
    return;
  }
  const banner = S.premium ? "" : `<div class="card warn"><h3>Subscription required</h3><p class="sub">Subscribe to start the daily exams.</p><button class="btn" data-go="account">Subscribe now</button></div>`;
  const cards = S.states.map((st) => {
    const m = st.meta;
    const mine = S.ctx.scores.filter((x) => x.examId === m.id).sort((a, b) => b.attemptNo - a.attemptNo);
    const latest = mine[0];
    const best = mine.reduce((a, b) => Math.max(a, b.percent || 0), 0);
    const map = {
      passed: ["ok", "Passed"], ready: ["gold", "Ready"], retry: ["gold", "Retry"], wait: ["info", "Tomorrow"],
      inprogress: ["info", "In progress"], pending: ["info", "Result pending"], locked: ["", "Locked"]
    };
    const [cls, label] = map[st.status];
    let action = "";
    if (S.premium && (st.status === "ready" || st.status === "retry" || st.status === "inprogress")) {
      action = `<a class="btn sm" style="margin-top:10px" href="exam.html?e=${encodeURIComponent(m.id)}">${st.status === "inprogress" ? "Resume" : st.status === "retry" ? "Retry" : "Start"}</a>`;
    }
    const res = latest ? ` <a class="btn sm ghost" style="margin-top:10px" href="result.html?s=${encodeURIComponent(latest.id)}">View result</a>` : "";
    return `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center">
      <h3 style="margin:0">Day ${m.dayNumber}</h3><span class="chip ${cls}">${label}</span></div>
      <p class="sub" style="margin:6px 0 0">${esc(m.title)}</p>
      <div class="muted small">${qCount(m)} questions &bull; ${m.durationMin} min${mine.length ? ` &bull; Best ${Math.round(best)}% &bull; ${mine.length} attempt${mine.length > 1 ? "s" : ""}` : ""}</div>
      ${action}${res}</div>`;
  }).join("");
  view.innerHTML = `<div class="page-title">Your exams</div>${banner}${cards}`;
  bindGo();
}

// ---------------------------------------------------------------- RANKING
async function loadRank() {
  try {
    const [f, t] = await Promise.all([
      getDocs(query(collection(db, "board"), where("referrerUid", "==", S.uid))),
      getDocs(query(collection(db, "board"), orderBy("points", "desc"), limit(20)))
    ]);
    S.friends = f.docs.map((d) => ({ id: d.id, ...d.data() }));
    S.top = t.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    S.friends = S.friends || []; S.top = S.top || [];
    toast("Could not load the ranking.", "err");
  }
}

async function viewRank() {
  view.innerHTML = '<div class="page-title">Ranking</div><div class="card muted">Loading...</div>';
  if (!S.top) await loadRank();
  if (S.tab !== "rank") return;
  const me = { id: S.uid, name: firstName(S.profile.name), state: S.profile.state, points: S.board.points || 0, daysPassed: S.board.daysPassed || 0 };
  let rows;
  if (S.rankMode === "friends") {
    rows = [...S.friends, me].sort((a, b) => (b.points || 0) - (a.points || 0));
  } else {
    rows = [...S.top];
    if (!rows.some((r) => r.id === S.uid)) rows.push(me);
  }
  const body = rows.map((r, i) => `<div class="item ${r.id === S.uid ? "me" : ""}">
      <div style="display:flex;align-items:center;gap:8px"><span class="rank">${i + 1}</span>
      <div><div class="t">${esc(r.name)}${r.id === S.uid ? " (You)" : ""}</div><div class="s">${esc(r.state || "")} &bull; ${r.daysPassed || 0} days cleared</div></div></div>
      <b>${r.points || 0}</b></div>`).join("");
  const empty = S.rankMode === "friends" && !S.friends.length ?
    '<p class="sub" style="margin-top:10px">No friends have joined yet. Share your referral code from the Refer tab.</p>' : "";
  view.innerHTML = `<div class="page-title">Ranking</div>
    <div class="tabs"><button class="tab ${S.rankMode === "friends" ? "active" : ""}" data-m="friends">My friends</button>
    <button class="tab ${S.rankMode === "all" ? "active" : ""}" data-m="all">Top 20</button></div>
    <div class="card">${body}${empty}</div>
    <p class="muted small">Points = marks scored + ${20} bonus for every day you pass.</p>`;
  view.querySelectorAll("[data-m]").forEach((b) => { b.onclick = () => { S.rankMode = b.dataset.m; viewRank(); }; });
}

// ---------------------------------------------------------------- REFER
async function viewRefer() {
  view.innerHTML = '<div class="page-title">Refer friends</div><div class="card muted">Loading...</div>';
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
  view.innerHTML = '<div class="page-title">Account</div><div class="card muted">Loading...</div>';
  if (!S.payments) await loadPayments();
  if (S.tab !== "account") return;
  const s = S.ctx.settings;
  const pending = S.payments.find((p) => p.status === "pending");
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
    <div class="item"><div><div class="t">₹${p.amount} &bull; ${esc(p.utr)}</div><div class="s">${fmtDateTime(p.at)}</div></div>
    <span class="chip ${p.status === "approved" ? "ok" : p.status === "rejected" ? "bad" : "info"}">${p.status}</span></div>`).join("")}</div>` : "";

  const support = (s.whatsapp || s.supportEmail) ? `<div class="card"><h3>Support</h3>
    ${s.whatsapp ? `<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/${esc(s.whatsapp)}">Chat on WhatsApp</a>` : ""}
    ${s.supportEmail ? `<a class="btn ghost" href="mailto:${esc(s.supportEmail)}">Email support</a>` : ""}</div>` : "";

  view.innerHTML = `<div class="page-title">Account</div>
    <div class="card"><h3>${esc(S.profile.name)}</h3><div class="muted small">+91 ${esc(S.profile.phone)}</div>
      <div style="margin-top:8px">${S.premium ? `<span class="chip ok">Premium until ${fmtDate(expMs())}</span>` : '<span class="chip bad">No active plan</span>'}</div></div>
    ${sub}${payHist}
    <div class="card"><h3>Profile and exam time</h3>
      <label for="pName">Name</label><input id="pName" maxlength="60" value="${esc(S.profile.name)}">
      <label for="pState">State</label><select id="pState">${STATES.map((x) => `<option ${x === S.profile.state ? "selected" : ""}>${x}</option>`).join("")}</select>
      <label for="pTime">Daily exam time</label><input id="pTime" type="time" value="${esc(examTime())}">
      <div class="hint">Your daily exam opens at this time. Each exam stays open for its full duration once you start it.</div>
      <button class="btn" id="saveP">Save changes</button></div>
    ${support}
    <button class="btn ghost" id="lo">Log out</button>`;

  $("lo").onclick = doLogout;
  $("saveP").onclick = saveProfile;
  if ($("cu")) $("cu").onclick = () => copyText(s.upiId);
  if ($("paySend")) $("paySend").onclick = submitPayment;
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
