import { auth, db } from "../js/fb.js";
import {
  signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, getDocs, getDoc, doc, setDoc, updateDoc, deleteDoc, writeBatch, query, orderBy, limit,
  Timestamp, serverTimestamp
} from "../js/fb.js";
import { parseCSV, csvEscape, buildQuestions, gradeAttempt, totalPoints, DAY_MS } from "../js/logic.js";
import { esc, toast, fmtDate, fmtDateTime, tsMs } from "../js/ui.js";

const $ = (id) => document.getElementById(id);
const say = (t, k) => { $("msg").textContent = t || ""; $("msg").className = "msg " + (k || ""); };
const A = { tab: "overview", users: [], payments: [], metas: [], board: {}, settings: {}, filter: "all", q: "", pfilter: "pending", preview: null };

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
  ({ overview, users, payments, exams, settings })[A.tab]();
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
      ${tile(pend.length, "Pending payments")}${tile(money(revenue), "Revenue (approved)")}${tile(A.metas.filter((m) => m.status === "live").length, "Live exams")}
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

// ------------------------------------------------------------ PAYMENTS
function payments() {
  const list = A.payments.filter((p) => A.pfilter === "all" || p.status === A.pfilter);
  $("content").innerHTML = `<div class="card">
    <div class="filters"><select id="pf"><option value="pending">Pending</option><option value="approved">Approved</option>
    <option value="rejected">Rejected</option><option value="all">All</option></select></div>
    <p class="warnbox">Always match the amount and transaction ID (UTR) with your bank or UPI app before approving.</p>
    <div id="plist">${list.map((p) => `<div class="row"><div><b>${esc(p.name)}</b> &bull; ${esc(p.phone)}
      <span class="chip ${p.status === "approved" ? "ok" : p.status === "rejected" ? "bad" : "info"}" style="margin-left:6px">${p.status}</span></div>
      <div class="meta">${money(p.amount)} &bull; UTR ${esc(p.utr)} &bull; ${fmtDateTime(p.at)}</div>
      ${p.status === "pending" ? `<div class="acts"><button class="btn sm ok" data-a="ok" data-id="${p.id}">Approve (${planDays()} days)</button>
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
    if (!confirm(`Approve ${money(p.amount)} from ${p.name} and add ${planDays()} days?`)) return;
    try {
      const base = isActive(u) ? u.exp : Date.now();
      const patch = { plan: "active", expiresAt: Timestamp.fromMillis(base + planDays() * DAY_MS) };
      if (!isActive(u)) patch.startAt = Timestamp.now();
      const batch = writeBatch(db);
      batch.update(doc(db, "users", u.id), patch);
      batch.update(doc(db, "payments", p.id), { status: "approved", days: planDays(), reviewedAt: serverTimestamp() });
      await batch.commit();
      toast("Approved and plan activated", "ok"); await loadAll();
    } catch (err) { toast("Could not approve.", "err"); }
  };
}

// ------------------------------------------------------------ EXAMS
function exams() {
  const next = (A.metas.length ? Math.max(...A.metas.map((m) => m.dayNumber)) : 0) + 1;
  $("content").innerHTML = `
    <div class="card"><h3>Create or replace an exam</h3>
      <p class="sub">Saving with an existing day number replaces that day's exam. Results already given are kept.</p>
      <div class="grid2">
        <div><label for="eDay">Day number</label><input id="eDay" type="number" min="1" value="${next}"></div>
        <div><label for="eDur">Duration (minutes)</label><input id="eDur" type="number" min="5" value="60"></div>
        <div><label for="eMc">Marks per correct</label><input id="eMc" type="number" step="0.25" min="0.25" value="2"></div>
        <div><label for="eNeg">Negative marks</label><input id="eNeg" type="number" step="0.25" min="0" value="0.5"></div>
        <div><label for="ePass">Pass percentage</label><input id="ePass" type="number" min="1" max="100" value="40"></div>
        <div><label for="eSt">Status</label><select id="eSt"><option value="live">Live (visible to users)</option><option value="draft">Draft (hidden)</option></select></div>
      </div>
      <label for="eTitle">Title</label><input id="eTitle" placeholder="e.g. SSC CGL Tier 1 Mock">
      <label for="eFile">Questions file (CSV)</label><input id="eFile" type="file" accept=".csv,text/csv">
      <div class="hint">Columns: subject, state, question, option A, option B, option C, option D, correct (A-D), explanation. Use ALL in state for common questions.</div>
      <button class="btn sm ghost" id="sample" style="margin-top:10px">Download sample CSV</button>
      <label for="eText">Or paste CSV text</label><textarea id="eText" placeholder="subject,state,question,A,B,C,D,correct,explanation"></textarea>
      <button class="btn" id="prev">Check questions</button>
      <div id="pv"></div>
    </div>
    <div class="card"><h3>Exams (${A.metas.length})</h3>${A.metas.map((m) => `<div class="row"><div><b>Day ${m.dayNumber}</b> &bull; ${esc(m.title)}
      <span class="chip ${m.status === "live" ? "ok" : ""}" style="margin-left:6px">${m.status}</span></div>
      <div class="meta">${m.questionCount} questions &bull; ${esc((m.subjects || []).join(", "))}<br>${m.durationMin} min &bull; +${m.marksCorrect} / -${m.negative} &bull; Pass ${m.passPercent}%</div>
      <div class="acts"><button class="btn sm ghost" data-a="tg" data-id="${m.id}">${m.status === "live" ? "Make draft" : "Make live"}</button>
      <button class="btn sm ghost" data-a="dl" data-id="${m.id}">Download CSV</button>
      <button class="btn sm" data-a="rg" data-id="${m.id}">Re-grade</button>
      <button class="btn sm danger" data-a="del" data-id="${m.id}">Delete</button></div></div>`).join("") || '<p class="sub">No exams yet.</p>'}
      <p class="hint" style="margin-top:10px">Tip: publish only the next few days as Live. Draft exams are hidden. Re-grade recalculates every submitted attempt on this device and refreshes the leaderboard.</p></div>`;

  $("sample").onclick = () => download("sample-questions.csv",
    "subject,state,question,option A,option B,option C,option D,correct,explanation\n" +
    "General Awareness,ALL,Who is known as the Father of the Indian Constitution?,Mahatma Gandhi,B. R. Ambedkar,Jawaharlal Nehru,Sardar Patel,B,Dr. B. R. Ambedkar chaired the Drafting Committee.\n" +
    "Quantitative Aptitude,ALL,What is 15% of 200?,20,25,30,35,C,15/100 x 200 = 30\n" +
    "General Awareness,Bihar,The capital of Bihar is,Patna,Ranchi,Lucknow,Kolkata,A,Patna is the capital of Bihar.\n");
  $("prev").onclick = preview;
  $("content").onclick = async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const m = A.metas.find((x) => x.id === b.dataset.id);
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
  $("pv").innerHTML = `<div class="warnbox"><b>${built.questions.length}</b> valid question(s) found. ${Object.entries(subj).map(([k, v]) => esc(k) + ": " + v).join(" &bull; ")}</div>
    ${built.errors.length ? `<div class="errlist">${built.errors.slice(0, 30).map(esc).join("<br>")}${built.errors.length > 30 ? "<br>..." : ""}</div>` : ""}
    <button class="btn" id="save" ${built.questions.length ? "" : "disabled"}>Save exam</button>`;
  if (built.questions.length) $("save").onclick = saveExam;
}

async function saveExam() {
  const day = Number($("eDay").value);
  const title = $("eTitle").value.trim();
  if (!day || day < 1) return toast("Enter a valid day number.", "err");
  if (!title) return toast("Enter a title.", "err");
  const { questions, answers, explanations, errors } = A.preview;
  if (errors.length && !confirm(`${errors.length} row(s) have errors and will be skipped. Save anyway?`)) return;
  const id = "day" + day;
  if (A.metas.some((m) => m.id === id) && !confirm(`Day ${day} already exists. Replace its questions?`)) return;
  const counts = {};
  questions.forEach((q) => { counts[q.state] = (counts[q.state] || 0) + 1; });
  const meta = {
    dayNumber: day, title, status: $("eSt").value,
    durationMin: Number($("eDur").value) || 60,
    marksCorrect: Number($("eMc").value) || 1,
    negative: Number($("eNeg").value) || 0,
    passPercent: Number($("ePass").value) || 40,
    subjects: [...new Set(questions.map((q) => q.subject))],
    counts, questionCount: questions.length, updatedAt: serverTimestamp()
  };
  const btn = $("save"); btn.disabled = true;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, "examMeta", id), meta);
    batch.set(doc(db, "examQ", id), { questions });
    batch.set(doc(db, "examKeys", id), { answers, explanations });
    await batch.commit();
    A.preview = null;
    toast("Exam saved", "ok"); await loadAll();
  } catch (e) { toast("Could not save. The file may be too large (limit about 1 MB per exam).", "err"); btn.disabled = false; }
}

async function toggleStatus(m) {
  try { await updateDoc(doc(db, "examMeta", m.id), { status: m.status === "live" ? "draft" : "live" }); await loadAll(); }
  catch (e) { toast("Could not update.", "err"); }
}

async function exportExam(m) {
  try {
    const [q, k] = await Promise.all([getDoc(doc(db, "examQ", m.id)), getDoc(doc(db, "examKeys", m.id))]);
    const ans = k.data().answers, ex = k.data().explanations || {};
    const rows = [["subject", "state", "question", "option A", "option B", "option C", "option D", "correct", "explanation"]];
    q.data().questions.forEach((x) => rows.push([x.subject, x.state, x.text, ...x.options, "ABCD"[ans[x.id]], ex[x.id] || ""]));
    download(`day${m.dayNumber}-questions.csv`, rows.map((r) => r.map(csvEscape).join(",")).join("\n"));
  } catch (e) { toast("Could not download.", "err"); }
}

async function delExam(m) {
  if (!confirm(`Delete Day ${m.dayNumber} (${m.title})? Users' past results stay, but the questions are removed.`)) return;
  try {
    const batch = writeBatch(db);
    ["examMeta", "examQ", "examKeys"].forEach((c) => batch.delete(doc(db, c, m.id)));
    await batch.commit(); toast("Deleted", "ok"); await loadAll();
  } catch (e) { toast("Could not delete.", "err"); }
}

async function regrade(m) {
  if (!confirm(`Re-grade every attempt for Day ${m.dayNumber}? This overwrites existing scores and updates the leaderboard.`)) return;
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
    <label for="sMail">Support email</label><input id="sMail" type="email" value="${esc(s.supportEmail || "")}">
    <label for="sAnn">Announcement (shown on every user's home screen)</label><textarea id="sAnn" maxlength="300">${esc(s.announcement || "")}</textarea>
    <button class="btn" id="sSave">Save settings</button></div>`;
  $("sSave").onclick = async () => {
    const data = {
      price: Number($("sPrice").value) || 0,
      planDays: Math.max(1, Number($("sDays").value) || 30),
      upiId: $("sUpi").value.trim(),
      payeeName: $("sPayee").value.trim(),
      whatsapp: $("sWa").value.replace(/\D/g, ""),
      supportEmail: $("sMail").value.trim(),
      announcement: $("sAnn").value.trim()
    };
    try { await setDoc(doc(db, "settings", "app"), data, { merge: true }); toast("Settings saved", "ok"); await loadAll(); }
    catch (e) { toast("Could not save.", "err"); }
  };
}
