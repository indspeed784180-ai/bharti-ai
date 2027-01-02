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
const A = { tab: "overview", users: [], payments: [], reports: [], rfilter: "open", metas: [], board: {}, settings: {}, filter: "all", q: "", pfilter: "pending", preview: null, course: "", day: "" };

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
    await syncExamIndex();
  } catch (err) {
    $("panel").classList.add("hidden");
    say(err.code === "permission-denied"
      ? "This account is not an admin. Check the admin UID in the Firestore rules."
      : "Could not load data. Check your connection.", "err");
  }
}

// Keeps settings/examIndex equal to the live exams; students read this one document
const plain = (v) => v && typeof v.toMillis === "function" ? { t: v.toMillis() }
  : Array.isArray(v) ? v.map(plain)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain(v[k])])) : v;
async function syncExamIndex() {
  try {
    const list = A.metas.filter((m) => m.status === "live");
    const s = await getDoc(doc(db, "settings", "examIndex"));
    if (s.exists() && JSON.stringify(plain(s.data().list)) === JSON.stringify(plain(list))) return;
    await setDoc(doc(db, "settings", "examIndex"), { list, updatedAt: serverTimestamp() });
    toast(`Student app updated: ${list.length} live exam(s)`, "ok");
  } catch (e) {
    // A stale list is worse than none: without it the app reads the exams directly
    try { await deleteDoc(doc(db, "settings", "examIndex")); } catch (x) { /* ignore */ }
    toast("Could not update the exam list for students. Open the admin panel again.", "err");
  }
}

const isActive = (u) => u.plan === "active" && u.exp && u.exp > Date.now();
const left = (u) => Math.max(0, Math.ceil((u.exp - Date.now()) / DAY_MS));
const planDays = () => Number(A.settings.planDays) || 30;
const userName = (uid) => (A.users.find((u) => u.id === uid) || {}).name || "-";
const money = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

function draw() {
  $("tabs").querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.t === A.tab));
  ({ overview, users, payments, exams, content, jobs, reports, settings })[A.tab]();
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

// ------------------------------------------------------------ JOBS
const JOB_FIELDS = [["title", "Job title *", "text"], ["org", "Department / board", "text"], ["posts", "Number of posts", "text"],
  ["qualification", "Qualification", "text"], ["age", "Age limit", "text"], ["lastDate", "Last date to apply *", "date"],
  ["applyUrl", "Official apply link *", "url"], ["noticeUrl", "Notification link (PDF)", "url"]];

async function jobs(editId) {
  $("content").innerHTML = '<div class="card"><p class="sub">Loading...</p></div>';
  let list;
  try { list = (await getDocs(collection(db, "jobs"))).docs.map((d) => ({ id: d.id, ...d.data() })); }
  catch (e) { $("content").innerHTML = '<div class="card"><p class="sub">Could not load jobs. Publish the new Firestore rules first.</p></div>'; return; }
  if (A.tab !== "jobs") return;
  list.sort((a, b) => String(b.lastDate).localeCompare(String(a.lastDate)));
  const old = list.find((j) => j.id === editId) || {};
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  $("content").innerHTML = `
    <div class="card"><h3>${old.id ? "Edit vacancy" : "Add a vacancy"}</h3>
      ${JOB_FIELDS.map(([k, l, t]) => `<label for="j_${k}">${l}</label><input id="j_${k}" type="${t}" value="${esc(old[k] || "")}">`).join("")}
      <button class="btn" id="jSave">${old.id ? "Save changes" : "Add vacancy"}</button>
      ${old.id ? '<button class="btn ghost" id="jCancel">Cancel</button>' : ""}</div>
    <div class="card"><h3>Vacancies (${list.length})</h3>
      ${list.map((j) => `<div class="row"><div><b>${esc(j.title)}</b> <span class="chip ${j.lastDate < today ? "bad" : "ok"}">${j.lastDate < today ? "Closed" : "Open"}</span></div>
        <div class="meta">${esc(j.org || "")} &bull; Last date ${esc(j.lastDate)}</div>
        <div class="acts"><button class="btn sm ghost" data-je="${j.id}">Edit</button><button class="btn sm danger" data-jd="${j.id}">Delete</button></div></div>`).join("") || '<p class="sub">No vacancies added yet.</p>'}</div>`;
  if ($("jCancel")) $("jCancel").onclick = () => jobs();
  $("jSave").onclick = async () => {
    const data = Object.fromEntries(JOB_FIELDS.map(([k]) => [k, $("j_" + k).value.trim()]));
    if (!data.title || !data.lastDate || !data.applyUrl) return toast("Enter the title, last date and apply link.", "err");
    if ([data.applyUrl, data.noticeUrl].some((u) => u && !/^https?:\/\//i.test(u))) return toast("Links must start with https://", "err");
    $("jSave").disabled = true;
    try { await setDoc(doc(db, "jobs", old.id || "job" + Date.now().toString(36)), data); toast("Vacancy saved", "ok"); jobs(); }
    catch (e) { toast("Could not save. Check that the new rules are published.", "err"); $("jSave").disabled = false; }
  };
  $("content").querySelectorAll("[data-je]").forEach((b) => b.onclick = () => { jobs(b.dataset.je); window.scrollTo(0, 0); });
  $("content").querySelectorAll("[data-jd]").forEach((b) => b.onclick = async () => {
    if (!confirm("Delete this vacancy?")) return;
    try { await deleteDoc(doc(db, "jobs", b.dataset.jd)); toast("Deleted", "ok"); } catch (e) { toast("Could not delete.", "err"); }
    jobs();
  });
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
const utrKey = (u) => String(u || "").replace(/\s+/g, "").toUpperCase();
// Other payments that carry the same transaction ID (the free month claim uses a fixed tag, so it is skipped)
const sameUtr = (p, list) => p.utr === REWARD_TAG ? [] : list.filter((x) => x.id !== p.id && utrKey(x.utr) === utrKey(p.utr));
function dupNote(p) {
  const d = sameUtr(p, A.payments);
  if (!d.length) return "";
  return `<p class="errlist">Same UTR used ${d.length} more time(s): ${d.map((x) => `${esc(x.name)} (${esc(x.status)})`).join(", ")}</p>`;
}
function payments() {
  const list = A.payments.filter((p) => A.pfilter === "all" || p.status === A.pfilter);
  $("content").innerHTML = `<div class="card">
    <div class="filters"><select id="pf"><option value="pending">Pending</option><option value="approved">Approved</option>
    <option value="rejected">Rejected</option><option value="all">All</option></select></div>
    <p class="warnbox">Always match the amount and transaction ID (UTR) with your bank or UPI app before approving.</p>
    <div id="plist">${list.map((p) => `<div class="row"><div><b>${esc(p.name)}</b> &bull; ${esc(p.phone)}
      <span class="chip ${p.status === "approved" ? "ok" : p.status === "rejected" ? "bad" : "info"}" style="margin-left:6px">${p.status}</span></div>
      <div class="meta">${p.utr === REWARD_TAG ? "FREE MONTH REWARD CLAIM (no payment)" : `${money(p.amount)} &bull; UTR ${esc(p.utr)}`} &bull; ${fmtDateTime(p.at)}</div>
      ${dupNote(p)}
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
      // also look in the database, in case the older payment is not in the loaded list
      let dups;
      try {
        const sn = await getDocs(query(collection(db, "payments"), where("utr", "==", p.utr)));
        const found = new Map([...A.payments, ...sn.docs.map((d) => ({ id: d.id, ...d.data() }))].map((x) => [x.id, x]));
        dups = sameUtr(p, [...found.values()]);
      } catch (err) { toast("Could not check the UTR.", "err"); return; }
      if (dups.some((x) => x.status === "approved") && !confirm(`WARNING: UTR ${p.utr} is ALREADY APPROVED for ${dups.find((x) => x.status === "approved").name}.\n\nApprove it again only if you have checked your bank and found two payments.`)) { rewardRef = null; return; }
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
    <div id="examList"></div>
    <div class="card gold"><h3>Build many days from a question bank</h3>
      <p class="sub">Upload one big CSV. Each day gets its own pool of questions from the bank, and every user receives a different random paper drawn from that day's pool. The Assam courses (ADRE, Assam Police) are built the same way and use days 1 to 30 of their own course.</p>
      <div class="grid2">
        <div><label for="bPreset">Exam pattern</label><select id="bPreset">${presetOptions(false)}</select></div>
        <div><label for="bPool">Pool per subject, per day</label><input id="bPool" type="number" min="1" max="150" value="40"></div>
        <div><label for="bFrom">From day</label><input id="bFrom" type="number" min="1" value="${next}"></div>
        <div><label for="bTo">To day</label><input id="bTo" type="number" min="1" value="${next + 29}"></div>
      </div>
      <label for="bSt">Status of the new exams</label>
      <select id="bSt"><option value="draft">Draft (hidden, recommended)</option><option value="live">Live</option></select>
      <label for="bFile">Question bank CSV (leave empty to use the bank you uploaded in the Content tab)</label><input id="bFile" type="file" accept=".csv,text/csv">
      <label for="bText">Or paste CSV text</label><textarea id="bText" placeholder="subject,state,question,option A,option B,option C,option D,correct,explanation"></textarea>
      <div class="hint">Subject names must match the pattern exactly: ${Object.values(SUBJ).join(" | ")}. Pool 40 with a paper of 25 means every user sees a different 25 of those 40.</div>
      <button class="btn" id="bGo">Create exams</button>
    </div>

    <div class="card"><h3>Create or replace one exam</h3>
      <p class="sub">Saving with an existing day number replaces that day's exam. Results already given are kept.</p>
      <label for="ePreset">Exam pattern</label><select id="ePreset">${presetOptions(true)}</select>
      <div class="grid2">
        <div><label for="eTrack">Course</label><select id="eTrack">${Object.values(TRACKS).map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select></div>
        <div><label for="eDay">Day number (within the course)</label><input id="eDay" type="number" min="1" max="99" value="${next}"></div>
        <div><label for="eDur">Duration (minutes)</label><input id="eDur" type="number" min="5" value="60"></div>
        <div><label for="eMc">Marks per correct</label><input id="eMc" type="number" step="0.25" min="0.25" value="2"></div>
        <div><label for="eNeg">Negative marks</label><input id="eNeg" type="number" step="0.25" min="0" value="0.5"></div>
        <div><label for="ePass">Pass percentage</label><input id="ePass" type="number" min="1" max="100" value="40"></div>
        <div><label for="eSt">Status</label><select id="eSt"><option value="live">Live (visible to users)</option><option value="draft">Draft (hidden)</option></select></div>
      </div>
      <label for="eTitle">Title</label><input id="eTitle" placeholder="e.g. SSC CGL Tier 1 Mock 1">
      <label for="eQuota">Questions per subject in each paper (section order)</label>
      <input id="eQuota" placeholder="General Awareness: 25, Quantitative Aptitude: 25">
      <div class="hint">Leave empty to show every question in the file to every user. If the file has more questions than the number here, each user gets a different random set.</div>
      <label for="eFile">Questions file (CSV)</label><input id="eFile" type="file" accept=".csv,text/csv">
      <div class="hint">Columns: subject, state, question, option A, option B, option C, option D, correct (A-D), explanation. Use ALL in state for common questions.</div>
      <button class="btn sm ghost" id="sample" style="margin-top:10px">Download sample CSV</button>
      <label for="eText">Or paste CSV text</label><textarea id="eText" placeholder="subject,state,question,A,B,C,D,correct,explanation"></textarea>
      <button class="btn" id="prev">Check questions</button>
      <div id="pv"></div>
    </div>

    <div class="card"><h3>Exam time for many days</h3>
      <p class="sub">The first day gets this date and time, and every next day the same time one day later. These exams are also made Live.</p>
      <label for="scTrack">Course</label><select id="scTrack">${Object.values(TRACKS).map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select>
      <div class="grid2"><div><label for="scFrom">From day</label><input id="scFrom" type="number" min="1" value="1"></div>
      <div><label for="scTo">To day</label><input id="scTo" type="number" min="1" value="30"></div></div>
      <label for="scAt">Date and time of the first day</label><input id="scAt" type="datetime-local">
      <button class="btn" id="scGo">Set exam times</button></div>

    <div class="card"><h3>Release control</h3>
      <p class="sub">Keep upcoming days hidden. Make only the next few days Live.</p>
      <select id="lvTrack">${Object.values(TRACKS).map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select>
      <div class="filters"><input id="lvDay" type="number" min="0" placeholder="Make Live up to day..." style="flex:1">
      <button class="btn sm" id="lvGo">Apply</button></div>
      <div class="hint">Days up to this number become Live. All later days become Draft.</div>
    </div>`;

  examList();
  $("sample").onclick = () => download("sample-questions.csv",
    "subject,state,question,option A,option B,option C,option D,correct,explanation\n" +
    "General Awareness,ALL,Who is known as the Father of the Indian Constitution?,Mahatma Gandhi,B. R. Ambedkar,Jawaharlal Nehru,Sardar Patel,B,Dr. B. R. Ambedkar chaired the Drafting Committee.\n" +
    "Quantitative Aptitude,ALL,What is 15% of 200?,20,25,30,35,C,15/100 x 200 = 30\n" +
    "General Awareness,Bihar,The capital of Bihar is,Patna,Ranchi,Lucknow,Kolkata,A,Patna is the capital of Bihar.\n");
  $("ePreset").onchange = (e) => {
    const p = PRESETS[e.target.value]; if (!p) return;
    $("eTrack").value = trackOfPreset(p);
    $("eDur").value = p.dur; $("eMc").value = p.mc; $("eNeg").value = p.neg; $("ePass").value = p.pass;
    $("eQuota").value = quotaText(p.q);
    if (!$("eTitle").value.trim()) $("eTitle").value = `${p.name} Mock ${$("eDay").value}`;
  };
  $("prev").onclick = preview;
  $("bGo").onclick = createFromBank;
  $("lvGo").onclick = liveUpTo;
  $("scGo").onclick = scheduleMany;
  $("content").onclick = async (e) => {
    const c = e.target.closest("button[data-course]");
    if (c) { A.course = c.dataset.course; A.day = ""; return examList(); }
    const w = e.target.closest("button[data-wipe]");
    if (w) return deleteAll(w.dataset.wipe);
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const m = A.metas.find((x) => x.id === b.dataset.id);
    if (b.dataset.a === "settime") return setTime(m, $("tm_" + m.id).value);
    if (b.dataset.a === "notime") return setTime(m, null);
    if (b.dataset.a === "publish-now") return publishNow(m);
    if (b.dataset.a === "tg") return toggleStatus(m);
    if (b.dataset.a === "dl") return exportExam(m);
    if (b.dataset.a === "rg") return regrade(m);
    if (b.dataset.a === "del") return delExam(m);
  };
}

async function preview() {
  const f = $("eFile").files[0];
  const text = f ? await f.text() : $("eText").value;
  if (!text.trim()) { $("pv").innerHTML = '<p class="errlist">Please choose a CSV file or paste CSV text.</p>'; return; }
  const built = buildQuestions(parseCSV(text));
  A.preview = built;
  const subj = {};
  built.questions.forEach((q) => { subj[q.subject] = (subj[q.subject] || 0) + 1; });
  const { quotas } = parseQuota($("eQuota").value);
  const notes = [];
  Object.keys(quotas).forEach((s) => {
    const n = subj[s] || 0;
    if (!n) notes.push(`"${s}" has quota ${quotas[s]} but no questions in the file. Check the subject name.`);
    else if (n < quotas[s]) notes.push(`${s}: only ${n} questions for a quota of ${quotas[s]}. Users will get a shorter section.`);
    else if (n === quotas[s]) notes.push(`${s}: pool equals quota, so everyone gets the same questions (only the order differs). Add more questions for variety.`);
  });
  if (Object.keys(quotas).length) Object.keys(subj).forEach((s) => { if (!quotas[s]) notes.push(`"${s}" is not in the quota list, so all ${subj[s]} of its questions will be shown.`); });
  $("pv").innerHTML = `<div class="warnbox"><b>${built.questions.length}</b> valid question(s) found. ${Object.entries(subj).map(([k, v]) => esc(k) + ": " + v).join(" &bull; ")}</div>
    ${notes.length ? `<div class="errlist">${notes.map(esc).join("<br>")}</div>` : ""}
    ${built.errors.length ? `<div class="errlist">${built.errors.slice(0, 30).map(esc).join("<br>")}${built.errors.length > 30 ? "<br>..." : ""}</div>` : ""}
    <button class="btn" id="save" ${built.questions.length ? "" : "disabled"}>Save exam</button>`;
  if (built.questions.length) $("save").onclick = saveExam;
}

function makeMeta({ day, title, status, dur, mc, neg, pass, questions, quotaStr, track }) {
  const counts = {}, pool = {};
  questions.forEach((q) => { counts[q.state] = (counts[q.state] || 0) + 1; pool[q.subject] = (pool[q.subject] || 0) + 1; });
  const { order, quotas } = parseQuota(quotaStr);
  const meta = {
    dayNumber: day, title, status, durationMin: dur, marksCorrect: mc, negative: neg, passPercent: pass,
    subjects: Object.keys(pool), counts, pool, questionCount: questions.length, updatedAt: serverTimestamp()
  };
  if (track && track !== "ssc") meta.track = track;
  if (order.length) {
    meta.quotas = quotas;
    meta.subjectOrder = order;
    meta.paperSize = Object.keys(pool).reduce((a, s) => a + (quotas[s] ? Math.min(quotas[s], pool[s]) : pool[s]), 0);
  }
  const old = A.metas.find((m) => m.dayNumber === day);
  if (old && old.openAt) meta.openAt = old.openAt; // replacing the questions keeps the exam time
  return meta;
}

async function saveExam() {
  const track = $("eTrack").value, dayIn = Number($("eDay").value);
  if (!dayIn || dayIn < 1 || dayIn > 99) return toast("Enter a valid day number (1 to 99).", "err");
  const day = offsetOf(track) + dayIn;
  const title = $("eTitle").value.trim();
  if (!title) return toast("Enter a title.", "err");
  const { questions, answers, explanations, explAs, explHi, errors } = A.preview;
  if (errors.length && !confirm(`${errors.length} row(s) have errors and will be skipped. Save anyway?`)) return;
  const id = "day" + day;
  if (A.metas.some((m) => m.id === id) && !confirm(`Day ${dayIn} of this course already exists. Replace its questions?`)) return;
  const meta = makeMeta({
    day, title, status: $("eSt").value,
    dur: Number($("eDur").value) || 60, mc: Number($("eMc").value) || 1, neg: Number($("eNeg").value) || 0,
    pass: Number($("ePass").value) || 40, questions, quotaStr: $("eQuota").value, track
  });
  const btn = $("save"); btn.disabled = true;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, "examMeta", id), meta);
    batch.set(doc(db, "examQ", id), { questions });
    batch.set(doc(db, "examKeys", id), { answers, explanations, explanationsAs: explAs || {}, explanationsHi: explHi || {} });
    await batch.commit();
    A.preview = null;
    toast("Exam saved", "ok"); await loadAll();
  } catch (e) { toast("Could not save. The file may be too large (limit about 1 MB per exam).", "err"); btn.disabled = false; }
}

const shuffled = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

async function createFromBank() {
  const preset = PRESETS[$("bPreset").value];
  const from = Number($("bFrom").value), to = Number($("bTo").value);
  const poolN = Math.min(150, Math.max(1, Number($("bPool").value) || 40));
  if (!(from >= 1) || !(to >= from) || to - from > 59) return toast("Enter a valid day range (up to 60 days).", "err");
  const f = $("bFile").files[0];
  const text = f ? await f.text() : $("bText").value;
  let built;
  if (text.trim()) built = buildQuestions(parseCSV(text));
  else {
    say("Reading the question bank...");
    built = await bankAsBuilt(); say("");
    if (!built.questions.length) return toast("Upload the question bank in the Content tab first, or choose a CSV here.", "err");
  }
  const bySubj = {};
  built.questions.forEach((q) => { (bySubj[q.subject] = bySubj[q.subject] || []).push(q); });
  const missing = preset.q.map((x) => x[0]).filter((s) => !bySubj[s]);
  if (missing.length) return say(`The bank has no questions for: ${missing.join(", ")}. Subject names must match exactly.`, "err");

  if (to > 99) return toast("Day numbers must be 99 or less.", "err");
  const days = to - from + 1;
  const lines = preset.q.map(([s, quota]) => {
    const have = bySubj[s].length, take = Math.min(poolN, have);
    const reuse = Math.max(0, Math.round((take * days) / have * 10) / 10);
    return `${s}: ${have} in bank, ${take} per day${have < quota ? " (below the quota " + quota + "!)" : ""}${reuse > 1 ? `, each question repeats about ${reuse}x` : ""}`;
  });
  if (!confirm(`Create ${days} exam(s), Day ${from} to Day ${to}, using ${preset.name}?\n\n${lines.join("\n")}\n\nExisting exams for these days will be replaced.`)) return;

  say("Creating exams...");
  try {
    await buildDays({ preset, from, to, poolN, built, bySubj, statusOf: () => $("bSt").value });
    say(""); toast(`${days} exam(s) created`, "ok"); await loadAll();
  } catch (e) { say("Could not create the exams. Try a smaller pool size or fewer days.", "err"); }
}

// Builds Day from..to from the given questions. statusOf(day) decides draft or live for each day.
async function buildDays({ preset, from, to, poolN, built, bySubj, statusOf }) {
  const pools = {}, ptr = {};
  preset.q.forEach(([s]) => { pools[s] = shuffled(bySubj[s]); ptr[s] = 0; });
  const quotaStr = quotaText(preset.q);
  const track = trackOfPreset(preset), off = offsetOf(track);
  let batch = writeBatch(db), inBatch = 0;
  for (let d = from; d <= to; d++) {
    const qs = [], answers = {}, explanations = {}, explAs = {}, explHi = {};
    for (const [s, quota] of preset.q) {
      // each day gets its own slice of the bank (about 1.3x the quota, so users still differ a little),
      // and the next day continues where this one stopped, so no question repeats until the bank is used up
      const list = pools[s], n = Math.min(Math.max(poolN || 0, 0) || Math.ceil(quota * 1.3), list.length);
      for (let i = 0; i < n; i++) {
        const src = list[(ptr[s] + i) % list.length];
        const id = "q" + (qs.length + 1);
        qs.push({ id, subject: src.subject, state: src.state, text: src.text, options: src.options, ...(src.as ? { as: src.as } : {}), ...(src.hi ? { hi: src.hi } : {}), ...(src.img ? { img: src.img } : {}) });
        answers[id] = built.answers[src.id];
        if (built.explanations[src.id]) explanations[id] = built.explanations[src.id];
        if (built.explAs && built.explAs[src.id]) explAs[id] = built.explAs[src.id];
        if (built.explHi && built.explHi[src.id]) explHi[id] = built.explHi[src.id];
      }
      ptr[s] = (ptr[s] + n) % list.length;
    }
    const meta = makeMeta({
      day: off + d, title: `${preset.name} Mock ${d}`, status: statusOf(d), dur: preset.dur, mc: preset.mc, neg: preset.neg,
      pass: preset.pass, questions: qs, quotaStr, track
    });
    batch.set(doc(db, "examMeta", "day" + (off + d)), meta);
    batch.set(doc(db, "examQ", "day" + (off + d)), { questions: qs });
    batch.set(doc(db, "examKeys", "day" + (off + d)), { answers, explanations, explanationsAs: explAs, explanationsHi: explHi });
    if (++inBatch >= 8) { await batch.commit(); batch = writeBatch(db); inBatch = 0; }
  }
  if (inBatch) await batch.commit();
}

// Random balanced demo exam from the stored bank
async function buildDemo(bySubj, n, title) {
  const lists = Object.values(bySubj).map((l) => shuf(l.filter((q) => q.state === "ALL")));
  const total = lists.reduce((a, l) => a + l.length, 0);
  if (total < 5) throw new Error("bank too small");
  const picked = [];
  for (let i = 0; picked.length < Math.min(n, total); i++) lists.forEach((l) => { if (l[i] && picked.length < n) picked.push(l[i]); });
  await setDoc(doc(db, "demo", "main"), {
    title: title || "SSC Demo Mock", marksCorrect: 2, negative: 0.5,
    questions: shuf(picked).map((q, j) => ({ ...q, id: "m" + (j + 1) })), updatedAt: serverTimestamp()
  });
  return picked.length;
}

async function liveUpTo() {
  const n = Number($("lvDay").value);
  if (!(n >= 0) || $("lvDay").value === "") return toast("Enter a day number.", "err");
  if (!A.metas.length) return toast("There are no exams yet.", "err");
  try {
    const batch = writeBatch(db);
    const tk = $("lvTrack").value, mine = A.metas.filter((m) => trackOfMeta(m) === tk);
    if (!mine.length) return toast("There are no exams in that course yet.", "err");
    mine.forEach((m) => batch.update(doc(db, "examMeta", m.id), { status: dispDay(m.dayNumber) <= n ? "live" : "draft" }));
    await batch.commit();
    toast(`${TRACKS[tk].name}: days up to ${n} are Live`, "ok"); await loadAll();
  } catch (e) { toast("Could not update.", "err"); }
}

async function toggleStatus(m) {
  try { await updateDoc(doc(db, "examMeta", m.id), { status: m.status === "live" ? "draft" : "live" }); await loadAll(); }
  catch (e) { toast("Could not update.", "err"); }
}

async function exportExam(m) {
  try {
    const [q, k] = await Promise.all([getDoc(doc(db, "examQ", m.id)), getDoc(doc(db, "examKeys", m.id))]);
    const ans = k.data().answers, ex = k.data().explanations || {}, exAs = k.data().explanationsAs || {}, exHi = k.data().explanationsHi || {};
    const rows = [["subject", "state", "question", "option A", "option B", "option C", "option D", "correct", "explanation",
      "Assamese question", "Assamese A", "Assamese B", "Assamese C", "Assamese D", "Assamese explanation", "course",
      "image", "Hindi question", "Hindi A", "Hindi B", "Hindi C", "Hindi D", "Hindi explanation"]];
    const tr = (t, e) => (t ? [t.t, ...t.o, e || t.e || ""] : ["", "", "", "", "", ""]);
    q.data().questions.forEach((x) => rows.push([x.subject, x.state, x.text, ...x.options, "ABCD"[ans[x.id]], ex[x.id] || "",
      ...tr(x.as, exAs[x.id]), "", x.img || "", ...tr(x.hi, exHi[x.id])]));
    download(`day${m.dayNumber}-questions.csv`, rows.map((r) => r.map(csvEscape).join(",")).join("\n"));
  } catch (e) { toast("Could not download.", "err"); }
}

// value for a datetime-local box, in this device's time
function localInput(ms) {
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

async function setTime(m, value) {
  if (value === "") return toast("Choose the date and time first.", "err");
  try {
    await updateDoc(doc(db, "examMeta", m.id), value === null ? { openAt: null }
      : { openAt: Timestamp.fromMillis(new Date(value).getTime()), status: "live" });
    toast(value === null ? "Exam time removed" : "Exam time set and exam is Live", "ok"); await loadAll();
  } catch (e) { toast("Could not save the time.", "err"); }
}

async function scheduleMany() {
  const tk = $("scTrack").value, from = Number($("scFrom").value), to = Number($("scTo").value), at = $("scAt").value;
  if (!at || !(from >= 1) || !(to >= from)) return toast("Enter the days and the date and time.", "err");
  const list = A.metas.filter((m) => trackOfMeta(m) === tk && dispDay(m.dayNumber) >= from && dispDay(m.dayNumber) <= to);
  if (!list.length) return toast("There are no exams for those days.", "err");
  if (!confirm(`Set the time of ${list.length} ${TRACKS[tk].name} exam(s) and make them Live?`)) return;
  try {
    const batch = writeBatch(db);
    list.forEach((m) => {
      const d = new Date(at); d.setDate(d.getDate() + dispDay(m.dayNumber) - from);
      batch.update(doc(db, "examMeta", m.id), { openAt: Timestamp.fromMillis(d.getTime()), status: "live" });
    });
    await batch.commit(); toast(`Time set for ${list.length} exams`, "ok"); await loadAll();
  } catch (e) { toast("Could not save the times.", "err"); }
}

async function deleteAll(what) {
  const list = what === "all" ? A.metas : A.metas.filter((m) => trackOfMeta(m) === A.course);
  if (!list.length) return;
  const name = what === "all" ? "EVERY course" : TRACKS[A.course].name;
  if (prompt(`This removes ${list.length} exam(s) of ${name}. Past results stay. Type DELETE to continue.`) !== "DELETE") return toast("Nothing was deleted.", "ok");
  say("Deleting, please wait...");
  try {
    for (let i = 0; i < list.length; i += 100) {
      const batch = writeBatch(db);
      list.slice(i, i + 100).forEach((m) => ["examMeta", "examQ", "examKeys"].forEach((c) => batch.delete(doc(db, c, m.id))));
      await batch.commit();
    }
    say(""); toast(`${list.length} exams deleted`, "ok");
  } catch (e) { say(""); toast("Could not delete everything. Try again.", "err"); }
  await loadAll();
}

async function delExam(m) {
  if (!confirm(`Delete Day ${dispDay(m.dayNumber)} (${m.title})? Users' past results stay, but the questions are removed.`)) return;
  try {
    const batch = writeBatch(db);
    ["examMeta", "examQ", "examKeys"].forEach((c) => batch.delete(doc(db, c, m.id)));
    await batch.commit(); toast("Deleted", "ok"); await loadAll();
  } catch (e) { toast("Could not delete.", "err"); }
}


async function publishNow(m) {
  if (!confirm(`Show the result of "${m.title}" now to everyone who has submitted?`)) return;
  try {
    await updateDoc(doc(db, "examMeta", m.id), { resultReleaseAt: Timestamp.now() });
    toast("Result published now.", "ok");
    await loadAll();
  } catch (e) { toast("Could not publish. Check Firestore rules.", "err"); }
}

// Shows exams only after a course is picked
function examList() {
  const mine = A.metas.filter((m) => trackOfMeta(m) === A.course);
  const shown = mine.filter((m) => !A.day || String(dispDay(m.dayNumber)) === A.day);
  const count = (id) => A.metas.filter((m) => trackOfMeta(m) === id).length;
  $("examList").innerHTML = `<div class="card"><h3>Exams</h3>
    <div style="display:flex;flex-wrap:wrap;gap:6px">${Object.values(TRACKS).map((t) =>
      `<button class="btn sm ${A.course === t.id ? "" : "ghost"}" data-course="${t.id}">${esc(t.name)} (${count(t.id)})</button>`).join("")}</div>
    ${!A.course ? '<p class="sub" style="margin-top:10px">Select a course to see its exams.</p>' : `
    <label for="dayPick">Day</label><select id="dayPick"><option value="">All days</option>${mine.map((m) =>
      `<option value="${dispDay(m.dayNumber)}" ${String(dispDay(m.dayNumber)) === A.day ? "selected" : ""}>Day ${dispDay(m.dayNumber)}</option>`).join("")}</select>
    ${shown.map((m) => `<div class="row"><div><b>Day ${dispDay(m.dayNumber)}</b> &bull; ${esc(m.title)}
      <span class="chip ${m.status === "live" ? "ok" : ""}" style="margin-left:6px">${m.status}</span>${m.openAt ? `<span class="chip gold" style="margin-left:6px">${new Date(m.openAt.toMillis()).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>` : ""}</div>
      <div class="meta">${m.paperSize ? `${m.paperSize} questions per user, from a pool of ${m.questionCount}` : `${m.questionCount} questions`} &bull; ${m.durationMin} min &bull; +${m.marksCorrect} / -${m.negative} &bull; Pass ${m.passPercent}%</div>
      <label for="tm_${m.id}">Exam time</label><input type="datetime-local" id="tm_${m.id}" value="${m.openAt ? localInput(m.openAt.toMillis()) : ""}">
      <div class="acts"><button class="btn sm" data-a="settime" data-id="${m.id}">Set time</button>
      ${m.openAt ? `<button class="btn sm ghost" data-a="notime" data-id="${m.id}">Remove time</button>` : ""}
      <button class="btn sm ghost" data-a="tg" data-id="${m.id}">${m.status === "live" ? "Make draft" : "Make live"}</button>
      <button class="btn sm ghost" data-a="publish-now" data-id="${m.id}">Result now</button>
      <button class="btn sm ghost" data-a="dl" data-id="${m.id}">Download CSV</button>
      <button class="btn sm" data-a="rg" data-id="${m.id}">Re-grade</button>
      <button class="btn sm danger" data-a="del" data-id="${m.id}">Delete</button></div></div>`).join("") || '<p class="sub">No exams in this course.</p>'}
    ${mine.length ? `<button class="btn danger" data-wipe="course">Delete all ${mine.length} exams of this course</button>` : ""}`}
    ${A.metas.length ? `<button class="btn ghost" data-wipe="all">Delete ALL exams (every course, ${A.metas.length})</button>` : ""}</div>`;
  if ($("dayPick")) $("dayPick").onchange = (e) => { A.day = e.target.value; examList(); };
}

async function regrade(m) {
  if (!confirm(`Re-grade every attempt for Day ${dispDay(m.dayNumber)} (${m.title})? This overwrites existing scores and updates the leaderboard.`)) return;
  say("Re-grading...");
  try {
    const [q, k, at] = await Promise.all([
      getDoc(doc(db, "examQ", m.id)), getDoc(doc(db, "examKeys", m.id)),
      getDocs(collection(db, "attempts"))
    ]);
    const attempts = at.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => a.examId === m.id);
    const batch = writeBatch(db);
    attempts.forEach((a) => {
      const g = gradeAttempt({ meta: m, questions: q.data().questions, answers: k.data().answers, attempt: a });
      batch.set(doc(db, "scores", a.id), {
        uid: a.uid, examId: m.id, dayNumber: a.dayNumber, attemptNo: a.attemptNo,
        total: g.total, correct: g.correct, wrong: g.wrong, skipped: g.skipped, marks: g.marks, maxMarks: g.maxMarks,
        percent: g.percent, passed: g.passed, points: g.points, by: "admin", gradedAt: serverTimestamp()
      });
    });
    await batch.commit();

    // Rebuild leaderboard cards for the affected users from all of their scores
    const all = (await getDocs(collection(db, "scores"))).docs.map((d) => d.data());
    const byUser = {};
    all.forEach((s) => { (byUser[s.uid] = byUser[s.uid] || []).push(s); });
    const uids = [...new Set(attempts.map((a) => a.uid))];
    for (let i = 0; i < uids.length; i += 400) {
      const b2 = writeBatch(db);
      uids.slice(i, i + 400).forEach((uid) => {
        const t = totalPoints(byUser[uid] || []);
        b2.set(doc(db, "board", uid), { points: t.points, daysPassed: t.daysPassed, days: t.days, updatedAt: serverTimestamp() }, { merge: true });
      });
      await b2.commit();
    }
    say(""); toast(`Re-graded ${attempts.length} attempt(s)`, "ok"); await loadAll();
  } catch (e) { say("Re-grade failed. Please try again.", "err"); }
}

// ------------------------------------------------------------ SETTINGS
function settings() {
  const s = A.settings;
  $("content").innerHTML = `<div class="card"><h3>App settings</h3>
    <div class="grid2">
      <div><label for="sPrice">Subscription price (₹)</label><input id="sPrice" type="number" min="0" value="${esc(s.price ?? "")}"></div>
      <div><label for="sDays">Plan length (days)</label><input id="sDays" type="number" min="1" value="${esc(s.planDays ?? 30)}"></div>
    </div>
    <label for="sUpi">UPI ID for payments</label><input id="sUpi" placeholder="yourname@bank" value="${esc(s.upiId || "")}">
    <label for="sPayee">Payee name (shown in the UPI app)</label><input id="sPayee" value="${esc(s.payeeName || "Bharti AI")}">
    <label for="sWa">Support WhatsApp number (with country code, digits only)</label><input id="sWa" placeholder="919876543210" value="${esc(s.whatsapp || "")}">
    <label for="sRef">Free days for a referrer when their friend subscribes (0 to switch off)</label><input id="sRef" type="number" min="0" max="90" value="${esc(s.referralDays ?? 7)}">
    <label for="sCh">WhatsApp channel link</label><input id="sCh" placeholder="https://whatsapp.com/channel/..." value="${esc(s.channelUrl || "")}">
    <label for="sMail">Support email</label><input id="sMail" type="email" value="${esc(s.supportEmail || "")}">
    <label for="sAnn">Announcement (shown on every user's home screen)</label><textarea id="sAnn" maxlength="300">${esc(s.announcement || "")}</textarea>
    <h3 style="margin-top:18px">Ads for users without premium</h3>
    <p class="hint">Leave empty until Google AdSense approves your site.</p>
    <label for="sAdC">AdSense publisher ID</label><input id="sAdC" placeholder="ca-pub-0000000000000000" value="${esc(s.adClient || "")}">
    <label for="sAdS">Ad unit (slot) number</label><input id="sAdS" inputmode="numeric" value="${esc(s.adSlot || "")}">
    <h3 style="margin-top:18px">Result schedule (all exams)</h3>
    <label for="sResTime">Daily result time, India time (leave empty for no fixed time)</label>
    <input id="sResTime" type="time" value="${typeof s.resultMinutes === "number" && s.resultMinutes >= 0 ? String(Math.floor(s.resultMinutes / 60)).padStart(2, "0") + ":" + String(s.resultMinutes % 60).padStart(2, "0") : ""}">
    <label for="sResDelay">Wait for late submissions</label>
    <select id="sResDelay">${[[0, "No wait"], [30, "30 minutes"], [60, "1 hour"], [120, "2 hours"], [360, "6 hours"], [1440, "24 hours"]].map(([v, t]) =>
      `<option value="${v}" ${(s.resultDelayMin ?? 60) === v ? "selected" : ""}>${t}</option>`).join("")}</select>
    <p class="hint">Exams submitted before the daily time open together at that time. Later ones open after the wait. With no fixed time, every result opens after the wait.</p>
    <button class="btn" id="sSave">Save settings</button></div>`;
  $("sSave").onclick = async () => {
    const data = {
      price: Number($("sPrice").value) || 0,
      planDays: Math.max(1, Number($("sDays").value) || 30),
      upiId: $("sUpi").value.trim(),
      payeeName: $("sPayee").value.trim(),
      whatsapp: $("sWa").value.replace(/\D/g, ""),
      supportEmail: $("sMail").value.trim(),
      channelUrl: $("sCh").value.trim(),
      referralDays: Math.min(90, Math.max(0, Math.floor(Number($("sRef").value) || 0))),
      announcement: $("sAnn").value.trim(),
      resultMinutes: $("sResTime").value ? $("sResTime").value.split(":").reduce((h, m) => Number(h) * 60 + Number(m), 0) : -1,
      resultDelayMin: Number($("sResDelay").value),
      adClient: $("sAdC").value.trim(),
      adSlot: $("sAdS").value.trim()
    };
    if (data.channelUrl && !/^https:\/\//i.test(data.channelUrl)) return toast("The channel link must start with https://", "err");
    try { await setDoc(doc(db, "settings", "app"), data, { merge: true }); toast("Settings saved", "ok"); await loadAll(); }
    catch (e) { toast("Could not save.", "err"); }
  };
}


// ------------------------------------------------------------ CONTENT (one question bank for practice, daily quiz, demo, exams)
const BUILD_DAYS = 60; // daily exams built per course by the bank upload
const CHUNK = 200; // questions per Firestore document (keeps each document far below the 1 MB limit)
const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const shuf = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const qid = (text) => "q" + hashStr(text.trim().toLowerCase()).toString(36);

function whyNone(text, built, needed) {
  const rows = parseCSV(text).length;
  const first = built.errors[0] ? " First problem: " + built.errors[0] : "";
  return `Found ${rows} row(s) and ${built.questions.length} valid question(s)${needed ? ", but " + needed + " are needed" : ""}.${first} Check that the file is the question bank CSV with 9 columns: subject, state, question, option A, B, C, D, correct, explanation.`;
}
async function readText(fileId, textId) {
  const f = $(fileId) && $(fileId).files[0];
  return f ? await f.text() : $(textId).value;
}
// all stored practice questions, grouped by subject
async function loadBank() {
  const snap = await getDocs(collection(db, "practiceBank"));
  const bySubj = {}, ids = [];
  snap.docs.forEach((d) => {
    ids.push(d.id);
    if (d.id === "_index") return;
    const x = d.data();
    (bySubj[x.subject] = bySubj[x.subject] || []).push(...(x.questions || []));
  });
  return { bySubj, ids };
}
async function bankAsBuilt() {
  const { bySubj } = await loadBank();
  const questions = [], answers = {}, explanations = {}, explAs = {}, explHi = {};
  Object.entries(bySubj).forEach(([subject, list]) => list.forEach((q) => {
    const id = "q" + (questions.length + 1);
    const hasAs = q.as && q.as.t && Array.isArray(q.as.o) && q.as.o.length === 4;
    questions.push({ id, subject, state: q.state, text: q.text, options: q.options, ...(hasAs ? { as: { t: q.as.t, o: q.as.o } } : {}),
      ...(q.hi ? { hi: { t: q.hi.t, o: q.hi.o } } : {}), ...(q.img ? { img: q.img } : {}) });
    answers[id] = q.answer;
    if (q.explanation) explanations[id] = q.explanation;
    if (hasAs && q.as.e) explAs[id] = q.as.e;
    if (q.hi && q.hi.e) explHi[id] = q.hi.e;
  }));
  return { questions, answers, explanations, explAs, explHi, errors: [] };
}
async function commitInBatches(ops) {
  for (let i = 0; i < ops.length; i += 15) {
    const batch = writeBatch(db);
    ops.slice(i, i + 15).forEach((f) => f(batch));
    await batch.commit();
  }
}

// ------------------------------------------------------------ Hindi and Assamese translation CSVs
// A translation never changes the answer: rows are matched by ID and options stay in the English order.
const LNAME = { hi: "Hindi", as: "Assamese" };
const hasTr = (q, code) => !!(q[code] && q[code].t);
const sameQ = (q) => q.text.trim().toLowerCase() + "|" + (q.img || "");

async function downloadSheet(code) {
  const name = LNAME[code];
  say("Reading the question bank...");
  try {
    const { bySubj } = await loadBank();
    const all = false;
    const rows = [["ID", "subject", "English question", "English A", "English B", "English C", "English D", "English explanation",
      `${name} question`, `${name} A`, `${name} B`, `${name} C`, `${name} D`, `${name} explanation`]];
    Object.entries(bySubj).forEach(([subject, list]) => {
      if (subject === "English Comprehension" || subject === "Assamese Language") return; // these test the language itself
      list.forEach((q) => {
        if (!all && hasTr(q, code)) return;
        const t = q[code] || {};
        rows.push([q.id, subject, q.text, ...q.options, q.explanation || "", t.t || "", ...(t.o || ["", "", "", ""]), t.e || ""]);
      });
    });
    say("");
    if (rows.length === 1) return toast(`Nothing left to translate into ${name}.`, "ok");
    download(`bharti-ai-${name.toLowerCase()}-sheet.csv`, "\ufeff" + rows.map((r) => r.map(csvEscape).join(",")).join("\n"));
  } catch (e) { say(""); toast("Could not make the sheet.", "err"); }
}

async function uploadTranslation(rows) {
  const code = String(rows[0][8]).trim().startsWith("Hindi") ? "hi" : "as", name = LNAME[code];
  const map = new Map(); let partial = 0;
  rows.slice(1).forEach((r) => {
    const [t, a, b, c, d, e] = r.slice(8, 14).map((x) => (x || "").trim());
    if (t && a && b && c && d) map.set(r[0].trim(), { en: (r[2] || "").trim().toLowerCase(), tr: { t, o: [a, b, c, d], ...(e ? { e } : {}) } });
    else if (t || a || b || c || d) partial++;
  });
  if (!map.size) return toast(`No filled rows found. Fill the question and all 4 options.`, "err");
  say("Matching questions...");
  try {
    const snap = await getDocs(collection(db, "practiceBank"));
    const ops = [], found = new Map(); let n = 0;
    snap.docs.forEach((d) => {
      if (d.id === "_index") return;
      const x = d.data(); let changed = false;
      (x.questions || []).forEach((q) => {
        const m = map.get(q.id);
        if (!m || m.en !== q.text.trim().toLowerCase()) return; // the English question was changed or ID is wrong
        q[code] = m.tr; found.set(sameQ(q), m.tr); changed = true; n++;
      });
      if (changed) ops.push((b) => b.set(doc(db, "practiceBank", d.id), x));
    });
    say("");
    if (!n) return toast("No question matched. Download a fresh sheet and try again.", "err");
    if (!confirm(`${name} will be added to ${n} question(s).${map.size > n ? `\n${map.size - n} row(s) did not match.` : ""}${partial ? `\n${partial} half-filled row(s) skipped.` : ""}`)) return;
    say("Uploading, please wait...");
    await commitInBatches(ops);
    // add the translation to exams that already exist, without changing their questions or order
    const field = code === "hi" ? "explanationsHi" : "explanationsAs";
    for (const m of A.metas) {
      const [qs, ks] = await Promise.all([getDoc(doc(db, "examQ", m.id)), getDoc(doc(db, "examKeys", m.id))]);
      if (!qs.exists() || !ks.exists()) continue;
      const qd = qs.data(), kd = ks.data(), ex = { ...(kd[field] || {}) };
      let changed = false;
      qd.questions.forEach((q) => {
        const tr = found.get(sameQ(q));
        if (!tr) return;
        q[code] = { t: tr.t, o: tr.o }; if (tr.e) ex[q.id] = tr.e; changed = true;
      });
      if (changed) await commitInBatches([(b) => b.set(doc(db, "examQ", m.id), qd), (b) => b.set(doc(db, "examKeys", m.id), { ...kd, [field]: ex })]);
    }
    say(""); toast(`${name} added to ${n} question(s)`, "ok"); content();
  } catch (e) { say(""); toast("Upload failed" + (e && e.code ? " (" + e.code + ")" : ""), "err"); }
}

// Makes exactly the papers written in the "paper" column (course:day|course:day) of the 30-day file
async function buildFromPack(rows, built) {
  if (built.errors.length) return say(`The 30-day file has ${built.errors.length} bad row(s), so no papers were made. ${built.errors[0]}`, "err");
  const col = rows[0].findIndex((x) => x.trim() === "paper");
  const papers = {};
  built.questions.forEach((q, i) => String(rows[i + 1][col] || "").split("|").forEach((ref) => {
    const [course, d] = ref.split(":");
    if (!PRESETS[course] || !(Number(d) >= 1 && Number(d) <= 99)) return;
    const k = course + "|" + Number(d);
    (papers[k] = papers[k] || []).push(q);
  }));
  const keys = Object.keys(papers);
  say("Making " + keys.length + " papers, please wait...");
  const had = Object.fromEntries(A.metas.map((m) => [m.dayNumber, m.status]));
  let batch = writeBatch(db), inBatch = 0;
  for (const k of keys) {
    const [course, d] = k.split("|"), preset = PRESETS[course], track = trackOfPreset(preset), day = offsetOf(track) + Number(d);
    const qs = [], answers = {}, explanations = {}, explanationsAs = {}, explanationsHi = {};
    papers[k].forEach((src, i) => {
      const id = "q" + (i + 1);
      qs.push({ id, subject: src.subject, state: src.state, text: src.text, options: src.options,
        ...(src.as ? { as: src.as } : {}), ...(src.hi ? { hi: src.hi } : {}), ...(src.img ? { img: src.img } : {}) });
      answers[id] = built.answers[src.id];
      if (built.explanations[src.id]) explanations[id] = built.explanations[src.id];
      if (built.explAs[src.id]) explanationsAs[id] = built.explAs[src.id];
      if (built.explHi[src.id]) explanationsHi[id] = built.explHi[src.id];
    });
    const meta = makeMeta({ day, title: `${preset.name} Mock ${d}`, status: had[day] || "draft", dur: preset.dur, mc: preset.mc,
      neg: preset.neg, pass: preset.pass, questions: qs, quotaStr: quotaText(preset.q), track });
    batch.set(doc(db, "examMeta", "day" + day), meta);
    batch.set(doc(db, "examQ", "day" + day), { questions: qs });
    batch.set(doc(db, "examKeys", "day" + day), { answers, explanations, explanationsAs, explanationsHi });
    if (++inBatch >= 8) { await batch.commit(); batch = writeBatch(db); inBatch = 0; }
  }
  if (inBatch) await batch.commit();
  await loadAll();
  return keys.length;
}

async function content() {
  $("content").innerHTML = '<div class="card muted">Loading...</div>';
  let idx = null, demoDoc = null, dailyN = 0;
  try {
    const [ix, dm, dl] = await Promise.all([
      getDoc(doc(db, "practiceBank", "_index")), getDoc(doc(db, "demo", "main")),
      getDocs(query(collection(db, "daily"), orderBy("date", "desc"), limit(60)))
    ]);
    idx = ix.exists() ? ix.data() : null; demoDoc = dm.exists() ? dm.data() : null; dailyN = dl.docs.filter((d) => (d.data().facts || []).length).length;
  } catch (e) { /* show empty state */ }
  const subs = idx && idx.subjects ? Object.entries(idx.subjects) : [];
  $("content").innerHTML = `
    <div class="card"><h3>1. Upload CSV (one box for everything)</h3>
      <p class="sub">Choose a question CSV, the 30-day file or a filled translation sheet. The app recognises which one it is. The 30-day file also makes Day 1 to Day 30 of the courses in it.</p>
      <div class="warnbox">${subs.length ? `Total <b>${idx.total}</b> questions &bull; ` + subs.map(([s, v]) => `${esc(s)}: <b>${v.count}</b>`).join(" &bull; ") : "No questions uploaded yet."}</div>
      <label for="pbMode">What to do with the existing bank</label>
      <select id="pbMode"><option value="add">Add these questions to the existing bank (duplicates are skipped)</option><option value="replace">Replace the whole bank with this file</option></select>
      <label for="pbFile">CSV file</label><input id="pbFile" type="file" accept=".csv,.txt,text/csv,text/plain">
      <label for="pbText">Or paste CSV text</label><textarea id="pbText"></textarea>
      <button class="btn" id="pbGo">Upload</button>
      <div class="grid2"><button class="btn ghost" id="hiDown">Download Hindi sheet</button><button class="btn ghost" id="asDown">Download Assamese sheet</button></div></div>

    <div class="card"><h3>2. Daily quiz (automatic)</h3>
      <p class="sub">Nothing to create. Every day the app picks 5 fresh questions from the bank (2 General Awareness, 1 Quantitative, 1 Reasoning, 1 English), and everyone sees the same quiz that day. It changes automatically at midnight (India time).</p>
      <h3 style="font-size:15px;margin-top:14px">Current affairs points (optional)</h3>
      <p class="sub">One point per line: <b>YYYY-MM-DD | text</b>. Points are shown on that date. Days with points: <b>${dailyN}</b>.</p>
      <textarea id="cfText" placeholder="2026-12-20 | India launched ...&#10;2026-12-20 | The RBI announced ..."></textarea>
      <button class="btn" id="cfGo">Save current affairs</button></div>

    <div class="card"><h3>Daily important questions (optional)</h3>
      <p class="sub">The app already has a built-in set. Upload a CSV to choose your own for a date: up to 5 rows per date, the first 3 are free for everyone.</p>
      <label for="imFile">CSV file</label><input id="imFile" type="file" accept=".csv,text/csv">
      <button class="btn" id="imGo">Upload important questions</button>
      <button class="btn sm ghost" id="imSample">Download sample CSV</button></div>

    <div class="card"><h3>3. Free demo exam</h3>
      <p class="sub">Shown to users who have not subscribed. ${demoDoc ? `Current demo: <b>${(demoDoc.questions || []).length}</b> questions.` : "No demo yet."} It is picked at random from the question bank. Press the button again any time for a fresh one.</p>
      <div class="grid2"><div><label for="dmTitle">Title</label><input id="dmTitle" value="${esc((demoDoc && demoDoc.title) || "SSC Demo Mock")}"></div>
        <div><label for="dmN">Questions</label><input id="dmN" type="number" min="5" max="50" value="10"></div></div>
      <button class="btn" id="dmGo">Make demo exam from the bank</button></div>`;

  $("pbGo").onclick = async () => {
    const text = await readText("pbFile", "pbText");
    if (!text.trim()) return toast("Choose the CSV or paste it.", "err");
    const rows = parseCSV(text);
    if (String((rows[0] || [])[0]).trim() === "ID") return uploadTranslation(rows);
    const isPack = (rows[0] || []).some((x) => x.trim() === "paper");
    const built = buildQuestions(rows);
    if (!built.questions.length) return toast(whyNone(text, built), "err");
    const mode = $("pbMode").value;
    say("Reading the current bank...");
    try {
      const old = mode === "add" ? await loadBank() : await loadBank().then((x) => ({ bySubj: {}, ids: x.ids }));
      const bySubj = {}; let dup = 0, added = 0, merged = 0;
      const seen = new Map();
      const push = (q, isNew) => {
        const key = q.subject + "|" + q.text.trim().toLowerCase() + "|" + (q.img || "");
        if (seen.has(key)) {
          if (isNew) {
            const ex = seen.get(key);
            if ((q.as && !ex.as) || (q.hi && !ex.hi)) { ex.as = ex.as || q.as; ex.hi = ex.hi || q.hi; if (!ex.as) delete ex.as; if (!ex.hi) delete ex.hi; merged++; } else dup++;
          }
          return;
        }
        seen.set(key, q); if (isNew) added++;
        (bySubj[q.subject] = bySubj[q.subject] || []).push(q);
      };
      Object.entries(old.bySubj).forEach(([s, l]) => l.forEach((q) => push({ ...q, subject: s }, false)));
      built.questions.forEach((q) => push({
        id: qid(q.text + (q.img || "")), subject: q.subject, state: q.state, text: q.text, options: q.options,
        answer: built.answers[q.id], explanation: built.explanations[q.id] || "",
        ...(q.as ? { as: { ...q.as, ...(built.explAs && built.explAs[q.id] ? { e: built.explAs[q.id] } : {}) } } : {}),
        ...(q.hi ? { hi: { ...q.hi, ...(built.explHi && built.explHi[q.id] ? { e: built.explHi[q.id] } : {}) } } : {}),
        ...(q.img ? { img: q.img } : {})
      }, true));
      const summary = Object.entries(bySubj).map(([s, l]) => `${s}: ${l.length}`).join("\n");
      say("");
      if (!confirm(`${added} new question(s) will be added${merged ? ", translations added to " + merged + " existing question(s)" : ""}${dup ? ", " + dup + " duplicate(s) skipped" : ""}${built.errors.length ? ", " + built.errors.length + " bad row(s) skipped" : ""}.\n\nBank after upload:\n${summary}${mode === "replace" ? "\n\nThe old bank will be deleted." : ""}${isPack ? "\n\nThe 30-day papers in this file will also be made. Existing exams of those days are replaced; new days start as Draft." : ""}`)) return;
      say("Uploading, please wait...");
      const ops = [], keep = new Set(["_index"]), index = {};
      Object.entries(bySubj).forEach(([s, l]) => {
        const mixed = shuf(l), n = Math.ceil(mixed.length / CHUNK), sl = slug(s);
        const sts = new Set(mixed.map((q) => q.state));
        index[s] = { slug: sl, chunks: n, count: mixed.length, only: sts.size === 1 && !sts.has("ALL") ? [...sts][0] : "" };
        for (let c = 0; c < n; c++) {
          const id = `${sl}_${c + 1}`; keep.add(id);
          const questions = mixed.slice(c * CHUNK, (c + 1) * CHUNK);
          ops.push((b) => b.set(doc(db, "practiceBank", id), { subject: s, chunk: c + 1, questions }));
        }
      });
      old.ids.filter((id) => !keep.has(id)).forEach((id) => ops.push((b) => b.delete(doc(db, "practiceBank", id))));
      const total = Object.values(index).reduce((a, v) => a + v.count, 0);
      ops.push((b) => b.set(doc(db, "practiceBank", "_index"), { subjects: index, total, updatedAt: serverTimestamp() }));
      await commitInBatches(ops);
      if (isPack) {
        const n = await buildFromPack(rows, built);
        if (!n) return;
        say(""); toast(`${n} papers made and ${total} questions saved`, "ok"); return content();
      }
      say(""); toast(`Question bank saved: ${total} questions`, "ok"); content();
    } catch (e) {
      say(""); toast("Upload failed" + (e && e.code ? " (" + e.code + ")" : "") + ". If it says permission-denied, publish the latest Firestore rules.", "err");
    }
  };

  $("hiDown").onclick = () => downloadSheet("hi");
  $("asDown").onclick = () => downloadSheet("as");

  $("cfGo").onclick = async () => {
    const by = {}, bad = [];
    $("cfText").value.split("\n").map((l) => l.trim()).filter(Boolean).forEach((l, i) => {
      const m = l.match(/^(\d{4}-\d{2}-\d{2})\s*\|\s*(.+)$/);
      if (!m) { bad.push(i + 1); return; }
      (by[m[1]] = by[m[1]] || []).push(m[2]);
    });
    if (bad.length) return toast(`Line ${bad.join(", ")}: use  YYYY-MM-DD | text`, "err");
    if (!Object.keys(by).length) return toast("Add at least one line.", "err");
    try {
      await commitInBatches(Object.entries(by).map(([date, facts]) => (b) => b.set(doc(db, "daily", date), { date, facts, updatedAt: serverTimestamp() }, { merge: true })));
      toast("Current affairs saved", "ok"); content();
    } catch (e) { toast("Could not save.", "err"); }
  };

  const IMP_HEAD = ["date", "question_en", "answer_en", "explanation_en", "question_hi", "answer_hi", "explanation_hi", "question_as", "answer_as", "explanation_as"];
  $("imSample").onclick = () => download("important-questions.csv", "\ufeff" + [IMP_HEAD,
    [new Date(Date.now() + 19800000).toISOString().slice(0, 10), "Why is 1826 an important year in the history of Assam?", "The Treaty of Yandabo was signed.", "It ended the First Anglo-Burmese War and brought Assam under British control.", "", "", "", "", "", ""]]
    .map((r) => r.map(csvEscape).join(",")).join("\n"));
  $("imGo").onclick = async () => {
    const f = $("imFile").files[0];
    if (!f) return toast("Choose the CSV file.", "err");
    const rows = parseCSV(await f.text());
    const head = (rows.shift() || []).map((x) => x.replace("\ufeff", "").trim().toLowerCase());
    if (IMP_HEAD.some((h, i) => head[i] !== h)) return toast("The first row must match the sample CSV.", "err");
    const by = {}, bad = [];
    rows.forEach((r, i) => {
      if (!r.some((x) => String(x).trim())) return;
      const c = IMP_HEAD.map((_, k) => String(r[k] || "").trim());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c[0]) || !c[1] || !c[2]) return bad.push(i + 2);
      const lang = (k) => (c[k] && c[k + 1] ? { q: c[k], a: c[k + 1], e: c[k + 2] } : null);
      const item = { en: lang(1) };
      if (lang(4)) item.hi = lang(4);
      if (lang(7)) item.as = lang(7);
      (by[c[0]] = by[c[0]] || []).push(item);
    });
    if (bad.length) return toast(`Row ${bad.slice(0, 5).join(", ")}: the date (YYYY-MM-DD), question and answer are needed.`, "err");
    const dates = Object.keys(by);
    if (!dates.length) return toast("No questions found in the file.", "err");
    if (dates.some((d) => by[d].length > 5)) return toast("Keep at most 5 questions for one date.", "err");
    try {
      await commitInBatches(dates.map((date) => (b) => b.set(doc(db, "daily", date), { date, important: by[date], updatedAt: serverTimestamp() }, { merge: true })));
      toast(`Important questions saved for ${dates.length} day(s)`, "ok"); content();
    } catch (e) { toast("Could not save.", "err"); }
  };

  $("dmGo").onclick = async () => {
    const n = Math.min(50, Math.max(5, Number($("dmN").value) || 10));
    say("Reading the question bank...");
    try {
      const { bySubj } = await loadBank();
      const c = await buildDemo(bySubj, n, $("dmTitle").value.trim());
      say(""); toast(`Demo saved with ${c} questions`, "ok"); content();
    } catch (e) { say(""); toast("Upload the question bank first (at least 5 questions).", "err"); }
  };
}
