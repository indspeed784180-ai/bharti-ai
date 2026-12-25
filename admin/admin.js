import { auth, db } from "../js/fb.js";
import {
  signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, getDocs, getDoc, doc, setDoc, updateDoc, deleteDoc, writeBatch, query, orderBy, limit,
  Timestamp, serverTimestamp, where
} from "../js/fb.js";
import { parseCSV, csvEscape, buildQuestions, gradeAttempt, totalPoints, DAY_MS, hashStr, rewardStatus, REWARD_TAG, TRACKS, trackOfMeta, dispDay } from "../js/logic.js";
import { esc, toast, fmtDate, fmtDateTime, tsMs } from "../js/ui.js";

const $ = (id) => document.getElementById(id);
const say = (t, k) => { $("msg").textContent = t || ""; $("msg").className = "msg " + (k || ""); };
const A = { tab: "overview", users: [], payments: [], reports: [], rfilter: "open", metas: [], board: {}, settings: {}, filter: "all", q: "", pfilter: "pending", preview: null };

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const b = e.submitter; b.disabled = true; say("Logging in...");
  try { await signInWithEmailAndPassword(auth, $("email").value.trim(), $("pass").value); say(""); }
  catch (err) { say("Incorrect email or password.", "err"); b.disabled = false; }
});
$("logout").onclick = () => signOut(auth);
$("tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  A.tab = b.dataset.t; draw();
});

onAuthStateChanged(auth, async (u) => {
  $("loginBox").classList.toggle("hidden", !!u);
  $("panel").classList.toggle("hidden", !u);
  $("logout").classList.toggle("hidden", !u);
  if (!u) { $("loginForm").querySelector("button").disabled = false; return; }
  await loadAll();
});

async function loadAll() {
  say("Loading...");
  try {
    const [us, ps, ms, bs, st] = await Promise.all([
      getDocs(query(collection(db, "users"), orderBy("createdAt", "desc"), limit(500))),
      getDocs(query(collection(db, "payments"), orderBy("createdAt", "desc"), limit(300))),
      getDocs(collection(db, "examMeta")),
      getDocs(collection(db, "board")),
      getDoc(doc(db, "settings", "app"))
    ]);
    A.users = us.docs.map((d) => ({ id: d.id, ...d.data(), exp: tsMs(d.data().expiresAt), joined: tsMs(d.data().createdAt) }));
    A.payments = ps.docs.map((d) => ({ id: d.id, ...d.data(), at: tsMs(d.data().createdAt) }));
    A.metas = ms.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.dayNumber - b.dayNumber);
    A.board = Object.fromEntries(bs.docs.map((d) => [d.id, d.data()]));
    A.settings = st.exists() ? st.data() : {};
    try {
      const rs = await getDocs(query(collection(db, "reports"), orderBy("createdAt", "desc"), limit(200)));
      A.reports = rs.docs.map((d) => ({ id: d.id, ...d.data(), at: tsMs(d.data().createdAt) }));
    } catch (e) { A.reports = []; }
    say("");
    draw();
  } catch (err) {
    $("panel").classList.add("hidden");
    say(err.code === "permission-denied"
      ? "This account is not an admin. Check the admin UID in the Firestore rules."
      : "Could not load data. Check your connection.", "err");
  }
}

const isActive = (u) => u.plan === "active" && u.exp && u.exp > Date.now();
const left = (u) => Math.max(0, Math.ceil((u.exp - Date.now()) / DAY_MS));
const planDays = () => Number(A.settings.planDays) || 30;
const userName = (uid) => (A.users.find((u) => u.id === uid) || {}).name || "-";
const money = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

function draw() {
  $("tabs").querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.t === A.tab));
  ({ overview, users, payments, exams, content, reports, settings })[A.tab]();
}

// ------------------------------------------------------------ OVERVIEW
function overview() {
  const active = A.users.filter(isActive);
  const soon = active.filter((u) => left(u) <= 7).sort((a, b) => a.exp - b.exp);
  const pend = A.payments.filter((p) => p.status === "pending");
  const revenue = A.payments.filter((p) => p.status === "approved").reduce((a, p) => a + (p.amount || 0), 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const newToday = A.users.filter((u) => u.joined && u.joined >= today.getTime()).length;
  const top = Object.entries(A.board).map(([id, b]) => ({ id, ...b })).sort((a, b) => b.points - a.points).slice(0, 5);
  const tile = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
  $("content").innerHTML = `
    <div class="agrid">
      ${tile(A.users.length, "Total users")}${tile(active.length, "Active subscribers")}${tile(newToday, "New today")}
      ${tile(pend.length, "Pending payments")}${tile(money(revenue), "Revenue (approved)")}${tile(A.metas.filter((m) => m.status === "live").length, "Live exams")}${tile(A.reports.filter((r) => r.status === "open").length, "Open reports")}
    </div>
    <div class="card"><h3>Expiring in 7 days (${soon.length})</h3>
      ${soon.map((u) => `<div class="item"><div><div class="t">${esc(u.name)}</div><div class="s">${esc(u.phone)}</div></div><span class="chip bad">${left(u)} days left</span></div>`).join("") || '<p class="sub">No one is expiring soon.</p>'}</div>
    <div class="card"><h3>Top 5 by points</h3>
      ${top.map((b, i) => `<div class="item"><div><div class="t">${i + 1}. ${esc(b.name)}</div><div class="s">${esc(b.state || "")} &bull; ${b.daysPassed || 0} days cleared</div></div><b>${b.points || 0}</b></div>`).join("") || '<p class="sub">No scores yet.</p>'}</div>`;
}

// ------------------------------------------------------------ USERS
function users() {
  const refCount = {};
  A.users.forEach((u) => { if (u.referredBy) refCount[u.referredBy] = (refCount[u.referredBy] || 0) + 1; });
  const term = A.q.toLowerCase();
  const list = A.users.filter((u) => {
    if (term && !((u.name || "").toLowerCase().includes(term) || String(u.phone || "").includes(term))) return false;
    if (A.filter === "active") return isActive(u);
    if (A.filter === "expired") return u.plan === "active" && !isActive(u) || u.plan === "expired";
    if (A.filter === "inactive") return u.plan === "none" || !u.plan;
    return true;
  });
  $("content").innerHTML = `
    <div class="card">
      <div class="filters"><input id="uq" type="search" placeholder="Search by name or mobile" value="${esc(A.q)}">
        <select id="uf"><option value="all">All</option><option value="active">Active</option><option value="expired">Expired</option><option value="inactive">No plan</option></select></div>
      <div class="muted small">${list.length} user${list.length === 1 ? "" : "s"}</div>
      <button class="btn sm ghost" id="uexp" style="margin-top:8px">Export all users (CSV)</button>
      <div id="ulist">${list.map((u) => {
        const b = A.board[u.id] || {};
        const act = isActive(u);
        return `<div class="row"><div><b>${esc(u.name)}</b>
          <span class="chip ${act ? "ok" : u.plan === "none" ? "" : "bad"}" style="margin-left:6px">${act ? "Active" : u.plan === "none" ? "No plan" : "Expired"}</span></div>
          <div class="meta">${esc(u.phone)} &bull; ${esc(u.state || "")} &bull; Joined ${fmtDate(u.joined)}<br>
          ${act ? `${left(u)} days left (till ${fmtDate(u.exp)})` : u.exp ? "Expired " + fmtDate(u.exp) : "Never subscribed"}<br>
          Points ${b.points || 0} &bull; Days cleared ${b.daysPassed || 0} &bull; Referrals ${refCount[u.id] || 0}${u.referredBy ? " &bull; Referred by " + esc(userName(u.referredBy)) : ""}<br>
          Code ${esc(u.referralCode || "-")}</div>
          <div class="acts"><button class="btn sm" data-a="act" data-id="${u.id}">${act ? "Extend plan" : "Activate plan"}</button>
          <button class="btn sm danger" data-a="exp" data-id="${u.id}" ${act ? "" : "disabled"}>Expire now</button></div></div>`;
      }).join("") || '<p class="sub">No users found.</p>'}</div></div>`;
  $("uf").value = A.filter;
  $("uq").oninput = (e) => { A.q = e.target.value; const p = e.target.selectionStart; users(); const n = $("uq"); n.focus(); n.setSelectionRange(p, p); };
  $("uf").onchange = (e) => { A.filter = e.target.value; users(); };
  $("uexp").onclick = exportUsers;
  $("ulist").onclick = (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const u = A.users.find((x) => x.id === b.dataset.id);
    if (b.dataset.a === "act") activate(u); else expire(u);
  };
}

async function activate(u, daysArg) {
  const d = daysArg || Number(prompt(`Days to add for ${u.name}?`, String(planDays())));
  if (!d || d < 1) return;
  const base = isActive(u) ? u.exp : Date.now();
  const patch = { plan: "active", expiresAt: Timestamp.fromMillis(base + d * DAY_MS) };
  if (!isActive(u)) patch.startAt = Timestamp.now();
  try {
    await updateDoc(doc(db, "users", u.id), patch);
    toast("Plan updated", "ok"); await loadAll();
  } catch (e) { toast("Could not update the plan.", "err"); }
}

async function expire(u) {
  if (!confirm(`End ${u.name}'s plan now?`)) return;
  try {
    await updateDoc(doc(db, "users", u.id), { plan: "expired", expiresAt: Timestamp.now() });
    toast("Plan ended", "ok"); await loadAll();
  } catch (e) { toast("Could not end the plan.", "err"); }
}

function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

function exportUsers() {
  const rows = [["Name", "Mobile", "State", "Plan", "Expiry", "Points", "Days cleared", "Referral code", "Joined"]];
  A.users.forEach((u) => {
    const b = A.board[u.id] || {};
    rows.push([u.name, u.phone, u.state, isActive(u) ? "active" : (u.plan || "none"), u.exp ? fmtDate(u.exp) : "", b.points || 0, b.daysPassed || 0, u.referralCode, fmtDate(u.joined)]);
  });
  download("bharti-ai-users.csv", rows.map((r) => r.map(csvEscape).join(",")).join("\n"));
}

async function findUser(id) {
  const hit = A.users.find((x) => x.id === id);
  if (hit) return hit;
  try { const sn = await getDoc(doc(db, "users", id)); if (sn.exists()) return { id, ...sn.data(), exp: tsMs(sn.data().expiresAt) }; } catch (e) { /* not found */ }
  return null;
}

// ------------------------------------------------------------ PAYMENTS
function payments() {
  const list = A.payments.filter((p) => A.pfilter === "all" || p.status === A.pfilter);
  $("content").innerHTML = `<div class="card">
    <div class="filters"><select id="pf"><option value="pending">Pending</option><option value="approved">Approved</option>
    <option value="rejected">Rejected</option><option value="all">All</option></select></div>
    <p class="warnbox">Always match the amount and transaction ID (UTR) with your bank or UPI app before approving.</p>
    <div id="plist">${list.map((p) => `<div class="row"><div><b>${esc(p.name)}</b> &bull; ${esc(p.phone)}
      <span class="chip ${p.status === "approved" ? "ok" : p.status === "rejected" ? "bad" : "info"}" style="margin-left:6px">${p.status}</span></div>
      <div class="meta">${p.utr === REWARD_TAG ? "FREE MONTH REWARD CLAIM (no payment)" : `${money(p.amount)} &bull; UTR ${esc(p.utr)}`} &bull; ${fmtDateTime(p.at)}</div>
      ${p.status === "pending" ? `<div class="acts"><button class="btn sm ok" data-a="ok" data-id="${p.id}">${p.utr === REWARD_TAG ? "Grant free" : "Approve"} (${planDays()} days)</button>
      <button class="btn sm danger" data-a="no" data-id="${p.id}">Reject</button></div>` : ""}</div>`).join("") || '<p class="sub">Nothing here.</p>'}</div></div>`;
  $("pf").value = A.pfilter;
  $("pf").onchange = (e) => { A.pfilter = e.target.value; payments(); };
  $("plist").onclick = async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const p = A.payments.find((x) => x.id === b.dataset.id);
    const u = A.users.find((x) => x.id === p.uid);
    if (b.dataset.a === "no") {
      if (!confirm("Reject this payment?")) return;
      try { await updateDoc(doc(db, "payments", p.id), { status: "rejected", reviewedAt: serverTimestamp() }); toast("Rejected", "ok"); await loadAll(); }
      catch (err) { toast("Could not update.", "err"); }
      return;
    }
    if (!u) { toast("User not found.", "err"); return; }
    let rewardRef = null;
    const refDays = A.settings.referralDays === undefined ? 7 : Number(A.settings.referralDays) || 0;
    if (p.utr === REWARD_TAG) {
      let r;
      try {
        const sn = await getDocs(query(collection(db, "scores"), where("uid", "==", p.uid)));
        r = rewardStatus(sn.docs.map((d) => d.data()));
      } catch (err) { toast("Could not check the scores.", "err"); return; }
      const line = `${p.name}: ${r.days} of ${r.need} exams cleared, average ${Math.round(r.avg)}% (needs ${r.minAvg}%).`;
      if (!r.eligible) { alert("Not eligible yet.\n\n" + line + "\n\nReject this claim, or re-grade their exams first."); return; }
      if (!confirm(`${line}\n\nGrant ${planDays()} free days?`)) return;
    } else {
      if (u.referredBy && !u.refRewarded && refDays > 0 && p.amount > 0) rewardRef = await findUser(u.referredBy);
      if (!confirm(`Approve ${money(p.amount)} from ${p.name} and add ${planDays()} days?${rewardRef ? `\n\nAlso add ${refDays} free days for ${rewardRef.name}, who referred this user.` : ""}`)) { rewardRef = null; return; }
    }
    try {
      const base = isActive(u) ? u.exp : Date.now();
      const patch = { plan: "active", expiresAt: Timestamp.fromMillis(base + planDays() * DAY_MS) };
      if (!isActive(u)) patch.startAt = Timestamp.now();
      const batch = writeBatch(db);
      if (rewardRef) {
        const rb = isActive(rewardRef) ? rewardRef.exp : Date.now();
        const rp = { plan: "active", expiresAt: Timestamp.fromMillis(rb + refDays * DAY_MS) };
        if (!isActive(rewardRef)) rp.startAt = Timestamp.now();
        batch.update(doc(db, "users", rewardRef.id), rp);
        patch.refRewarded = true;
      }
      batch.update(doc(db, "users", u.id), patch);
      batch.update(doc(db, "payments", p.id), { status: "approved", days: planDays(), reviewedAt: serverTimestamp() });
      await batch.commit();
      toast("Approved and plan activated", "ok"); await loadAll();
    } catch (err) { toast("Could not approve.", "err"); }
  };
}

// ------------------------------------------------------------ REPORTS (wrong-question reports from users)
function reports() {
  const list = A.reports.filter((r) => A.rfilter === "all" || r.status === A.rfilter);
  $("content").innerHTML = `<div class="card"><h3>Question reports</h3>
    <p class="sub">Users report wrong answers, typos or unclear questions here. Fix the question in your CSV and upload it again, then mark the report resolved.</p>
    <div class="filters"><select id="rf"><option value="open">Open</option><option value="resolved">Resolved</option><option value="all">All</option></select></div>
    <div id="rlist">${list.map((r) => `<div class="row"><div><b>${esc(r.subject || "Question")}</b>
      <span class="chip ${r.status === "open" ? "bad" : "ok"}" style="margin-left:6px">${r.status}</span></div>
      <div class="meta">${esc(r.text)}</div>
      <div class="meta"><b>Note:</b> ${esc(r.note || "(no note)")} &bull; ${esc(r.name || "")} &bull; ${esc(r.source || "")} &bull; ${fmtDateTime(r.at)}</div>
      <div class="acts">${r.status === "open" ? `<button class="btn sm ok" data-a="done" data-id="${r.id}">Mark resolved</button>` : ""}
      <button class="btn sm danger" data-a="del" data-id="${r.id}">Delete</button></div></div>`).join("") || '<p class="sub">No reports.</p>'}</div></div>`;
  $("rf").value = A.rfilter;
  $("rf").onchange = (e) => { A.rfilter = e.target.value; reports(); };
  $("rlist").onclick = async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    try {
      if (b.dataset.a === "del") { if (!confirm("Delete this report?")) return; await deleteDoc(doc(db, "reports", b.dataset.id)); }
      else await updateDoc(doc(db, "reports", b.dataset.id), { status: "resolved" });
      await loadAll();
    } catch (err) { toast("Could not update the report.", "err"); }
  };
}

// ------------------------------------------------------------ EXAMS
// Subject names used by the Assam courses (English Comprehension is shared with SSC)
const SUBA = { G: "General Knowledge", A: "Assam GK", M: "Mathematics", R: "Reasoning", E: "English Comprehension", L: "Assamese Language" };
const SUBJ = { R: "General Intelligence and Reasoning", G: "General Awareness", Q: "Quantitative Aptitude", E: "English Comprehension" };
// Typical SSC Tier 1 style patterns. Please check the latest SSC notification and edit the values if the pattern changes.
const PRESETS = {
  cgl:  { name: "SSC CGL Tier 1",   dur: 60, mc: 2, neg: 0.5,  pass: 40, q: [[SUBJ.R, 25], [SUBJ.G, 25], [SUBJ.Q, 25], [SUBJ.E, 25]] },
  chsl: { name: "SSC CHSL Tier 1",  dur: 60, mc: 2, neg: 0.5,  pass: 40, q: [[SUBJ.E, 25], [SUBJ.R, 25], [SUBJ.Q, 25], [SUBJ.G, 25]] },
  mts:  { name: "SSC MTS",          dur: 90, mc: 1, neg: 0.25, pass: 40, q: [[SUBJ.Q, 20], [SUBJ.R, 20], [SUBJ.E, 25], [SUBJ.G, 25]] },
  gd:   { name: "SSC GD Constable", dur: 60, mc: 2, neg: 0.5,  pass: 35, q: [[SUBJ.R, 20], [SUBJ.G, 20], [SUBJ.Q, 20], [SUBJ.E, 20]] },
  // Assam courses. Visible only to users whose state is Assam. These patterns follow what coaching sites report for the
  // latest notifications. Please check the official notice and edit the numbers in the single-exam form if they differ.
  adre3:  { name: "ADRE Grade III (HSSLC level)", track: "adre3",  dur: 120, mc: 1.5, neg: 0.25, pass: 40, q: [[SUBA.G, 20], [SUBA.A, 20], [SUBA.M, 20], [SUBA.R, 20], [SUBA.E, 20]] },
  adre4:  { name: "ADRE Grade IV",                 track: "adre4",  dur: 150, mc: 1,   neg: 0.25, pass: 40, q: [[SUBA.G, 30], [SUBA.A, 30], [SUBA.M, 30], [SUBA.E, 25], [SUBA.L, 20]] },
  police: { name: "Assam Police SI / Constable",   track: "police", dur: 180, mc: 1,   neg: 0.25, pass: 40, q: [[SUBA.G, 25], [SUBA.A, 25], [SUBA.R, 20], [SUBA.M, 20], [SUBA.L, 10]] }
};
const trackOfPreset = (p) => p.track || "ssc";
const offsetOf = (track) => (TRACKS[track] || TRACKS.ssc).offset;
const quotaText = (arr) => arr.map(([s, n]) => `${s}: ${n}`).join(", ");
function parseQuota(str) {
  const order = [], quotas = {};
  String(str || "").split(",").forEach((part) => {
    const i = part.lastIndexOf(":"); if (i < 0) return;
    const s = part.slice(0, i).trim(), n = Math.floor(Number(part.slice(i + 1)));
    if (s && n > 0) { order.push(s); quotas[s] = n; }
  });
  return { order, quotas };
}
const presetOptions = (withCustom) => (withCustom ? '<option value="">Custom</option>' : "") +
  Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${p.name} (${p.q.reduce((a, x) => a + x[1], 0)} questions, ${p.dur} min)</option>`).join("");

function exams() {
  const sscDays = A.metas.filter((m) => trackOfMeta(m) === "ssc").map((m) => m.dayNumber);
  const next = (sscDays.length ? Math.max(...sscDays) : 0) + 1;
  $("content").innerHTML = `
    <div class="card gold"><h3>Build many days from a question bank</h3>
      <p class="sub">Upload one big CSV. Each day gets its own pool of questions from the bank, and every user receives a different random paper drawn from that day's pool. The Assam courses (ADRE, Assam Police) are built the same way and use days 1 to 30 of their own course.</p>
      <div class="grid2">
        <div><label for="bPreset">Exam pattern</label><select id="bPreset">${presetOptions(false)}</select></div>
        <div><label for="bPool">Pool per subject, per day</label><input id="bPool" type="number" min="1" max="150" value="40"></div>
        <div><label for="bFrom">From day</label><input id="bFrom" type="number" min="1" value="${next}"></div>
        <div><label for="bTo">To day</label><input id="bTo" type="number" min="1" value="${next + 29}"></div>
      </div>
      <label for="bSt">Status of the new exams</label>
      <select id="bSt"><option value="draft">Draft (hidden, 
