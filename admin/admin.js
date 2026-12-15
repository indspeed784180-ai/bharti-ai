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
  ({ overview, users, payments, exams, content, settings })[A.tab]();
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
const SUBJ = { R: "General Intelligence and Reasoning", G: "General Awareness", Q: "Quantitative Aptitude", E: "English Comprehension" };
// Typical SSC Tier 1 style patterns. Please check the latest SSC notification and edit the values if the pattern changes.
const PRESETS = {
  cgl:  { name: "SSC CGL Tier 1",   dur: 60, mc: 2, neg: 0.5,  pass: 40, q: [[SUBJ.R, 25], [SUBJ.G, 25], [SUBJ.Q, 25], [SUBJ.E, 25]] },
  chsl: { name: "SSC CHSL Tier 1",  dur: 60, mc: 2, neg: 0.5,  pass: 40, q: [[SUBJ.E, 25], [SUBJ.R, 25], [SUBJ.Q, 25], [SUBJ.G, 25]] },
  mts:  { name: "SSC MTS",          dur: 90, mc: 1, neg: 0.25, pass: 40, q: [[SUBJ.Q, 20], [SUBJ.R, 20], [SUBJ.E, 25], [SUBJ.G, 25]] },
  gd:   { name: "SSC GD Constable", dur: 60, mc: 2, neg: 0.5,  pass: 35, q: [[SUBJ.R, 20], [SUBJ.G, 20], [SUBJ.Q, 20], [SUBJ.E, 20]] }
};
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
  const next = (A.metas.length ? Math.max(...A.metas.map((m) => m.dayNumber)) : 0) + 1;
  $("content").innerHTML = `
    <div class="card gold"><h3>Build many days from a question bank</h3>
      <p class="sub">Upload one big CSV. Each day gets its own pool of questions from the bank, and every user receives a different random paper drawn from that day's pool.</p>
      <div class="grid2">
        <div><label for="bPreset">Exam pattern</label><select id="bPreset">${presetOptions(false)}</select></div>
        <div><label for="bPool">Pool per subject, per day</label><input id="bPool" type="number" min="1" max="150" value="40"></div>
        <div><label for="bFrom">From day</label><input id="bFrom" type="number" min="1" value="${next}"></div>
        <div><label for="bTo">To day</label><input id="bTo" type="number" min="1" value="${next + 29}"></div>
      </div>
      <label for="bSt">Status of the new exams</label>
      <select id="bSt"><option value="draft">Draft (hidden, recommended)</option><option value="live">Live</option></select>
      <label for="bFile">Question bank (CSV)</label><input id="bFile" type="file" accept=".csv,text/csv">
      <label for="bText">Or paste CSV text</label><textarea id="bText" placeholder="subject,state,question,option A,option B,option C,option D,correct,explanation"></textarea>
      <div class="hint">Subject names must match the pattern exactly: ${Object.values(SUBJ).join(" | ")}. Pool 40 with a paper of 25 means every user sees a different 25 of those 40.</div>
      <button class="btn" id="bGo">Create exams</button>
    </div>

    <div class="card"><h3>Create or replace one exam</h3>
      <p class="sub">Saving with an existing day number replaces that day's exam. Results already given are kept.</p>
      <label for="ePreset">Exam pattern</label><select id="ePreset">${presetOptions(true)}</select>
      <div class="grid2">
        <div><label for="eDay">Day number</label><input id="eDay" type="number" min="1" value="${next}"></div>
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

    <div class="card"><h3>Release control</h3>
      <p class="sub">Keep upcoming days hidden. Make only the next few days Live.</p>
      <div class="filters"><input id="lvDay" type="number" min="0" placeholder="Make Live up to day..." style="flex:1">
      <button class="btn sm" id="lvGo">Apply</button></div>
      <div class="hint">Days up to this number become Live. All later days become Draft.</div>
    </div>

    <div class="card"><h3>Exams (${A.metas.length})</h3>${A.metas.map((m) => `<div class="row"><div><b>Day ${m.dayNumber}</b> &bull; ${esc(m.title)}
      <span class="chip ${m.status === "live" ? "ok" : ""}" style="margin-left:6px">${m.status}</span></div>
      <div class="meta">${m.paperSize ? `${m.paperSize} questions per user, from a pool of ${m.questionCount}` : `${m.questionCount} questions`} &bull; ${esc((m.subjects || []).join(", "))}<br>${m.durationMin} min &bull; +${m.marksCorrect} / -${m.negative} &bull; Pass ${m.passPercent}%</div>
      <div class="acts"><button class="btn sm ghost" data-a="tg" data-id="${m.id}">${m.status === "live" ? "Make draft" : "Make live"}</button>
      <button class="btn sm ghost" data-a="dl" data-id="${m.id}">Download CSV</button>
      <button class="btn sm" data-a="rg" data-id="${m.id}">Re-grade</button>
      <button class="btn sm danger" data-a="del" data-id="${m.id}">Delete</button></div></div>`).join("") || '<p class="sub">No exams yet.</p>'}
      <p class="hint" style="margin-top:10px">Re-grade recalculates every submitted attempt for that day on this device and refreshes the leaderboard.</p></div>`;

  $("sample").onclick = () => download("sample-questions.csv",
    "subject,state,question,option A,option B,option C,option D,correct,explanation\n" +
    "General Awareness,ALL,Who is known as the Father of the Indian Constitution?,Mahatma Gandhi,B. R. Ambedkar,Jawaharlal Nehru,Sardar Patel,B,Dr. B. R. Ambedkar chaired the Drafting Committee.\n" +
    "Quantitative Aptitude,ALL,What is 15% of 200?,20,25,30,35,C,15/100 x 200 = 30\n" +
    "General Awareness,Bihar,The capital of Bihar is,Patna,Ranchi,Lucknow,Kolkata,A,Patna is the capital of Bihar.\n");
  $("ePreset").onchange = (e) => {
    const p = PRESETS[e.target.value]; if (!p) return;
    $("eDur").value = p.dur; $("eMc").value = p.mc; $("eNeg").value = p.neg; $("ePass").value = p.pass;
    $("eQuota").value = quotaText(p.q);
    if (!$("eTitle").value.trim()) $("eTitle").value = `${p.name} Mock ${$("eDay").value}`;
  };
  $("prev").onclick = preview;
  $("bGo").onclick = createFromBank;
  $("lvGo").onclick = liveUpTo;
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

function makeMeta({ day, title, status, dur, mc, neg, pass, questions, quotaStr }) {
  const counts = {}, pool = {};
  questions.forEach((q) => { counts[q.state] = (counts[q.state] || 0) + 1; pool[q.subject] = (pool[q.subject] || 0) + 1; });
  const { order, quotas } = parseQuota(quotaStr);
  const meta = {
    dayNumber: day, title, status, durationMin: dur, marksCorrect: mc, negative: neg, passPercent: pass,
    subjects: Object.keys(pool), counts, pool, questionCount: questions.length, updatedAt: serverTimestamp()
  };
  if (order.length) {
    meta.quotas = quotas;
    meta.subjectOrder = order;
    meta.paperSize = Object.keys(pool).reduce((a, s) => a + (quotas[s] ? Math.min(quotas[s], pool[s]) : pool[s]), 0);
  }
  return meta;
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
  const meta = makeMeta({
    day, title, status: $("eSt").value,
    dur: Number($("eDur").value) || 60, mc: Number($("eMc").value) || 1, neg: Number($("eNeg").value) || 0,
    pass: Number($("ePass").value) || 40, questions, quotaStr: $("eQuota").value
  });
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
  if (!text.trim()) return toast("Choose the question bank CSV or paste it.", "err");
  const built = buildQuestions(parseCSV(text));
  const bySubj = {};
  built.questions.forEach((q) => { (bySubj[q.subject] = bySubj[q.subject] || []).push(q); });
  const missing = preset.q.map((x) => x[0]).filter((s) => !bySubj[s]);
  if (missing.length) return say(`The bank has no questions for: ${missing.join(", ")}. Subject names must match exactly.`, "err");

  const days = to - from + 1;
  const lines = preset.q.map(([s, quota]) => {
    const have = bySubj[s].length, take = Math.min(poolN, have);
    const reuse = Math.max(0, Math.round((take * days) / have * 10) / 10);
    return `${s}: ${have} in bank, ${take} per day${have < quota ? " (below the quota " + quota + "!)" : ""}${reuse > 1 ? `, each question repeats about ${reuse}x` : ""}`;
  });
  if (!confirm(`Create ${days} exam(s), Day ${from} to Day ${to}, using ${preset.name}?\n\n${lines.join("\n")}\n\nExisting exams for these days will be replaced.`)) return;

  const pools = {}, ptr = {};
  preset.q.forEach(([s]) => { pools[s] = shuffled(bySubj[s]); ptr[s] = 0; });
  const quotaStr = quotaText(preset.q);
  const status = $("bSt").value;
  say("Creating exams...");
  try {
    const batch = writeBatch(db);
    for (let d = from; d <= to; d++) {
      const qs = [], answers = {}, explanations = {};
      for (const [s] of preset.q) {
        const list = pools[s], n = Math.min(poolN, list.length);
        for (let i = 0; i < n; i++) {
          const src = list[(ptr[s] + i) % list.length];
          const id = "q" + (qs.length + 1);
          qs.push({ id, subject: src.subject, state: src.state, text: src.text, options: src.options });
          answers[id] = built.answers[src.id];
          if (built.explanations[src.id]) explanations[id] = built.explanations[src.id];
        }
        ptr[s] = (ptr[s] + n) % list.length;
      }
      const meta = makeMeta({
        day: d, title: `${preset.name} Mock ${d}`, status, dur: preset.dur, mc: preset.mc, neg: preset.neg,
        pass: preset.pass, questions: qs, quotaStr
      });
      batch.set(doc(db, "examMeta", "day" + d), meta);
      batch.set(doc(db, "examQ", "day" + d), { questions: qs });
      batch.set(doc(db, "examKeys", "day" + d), { answers, explanations });
    }
    await batch.commit();
    say(""); toast(`${days} exam(s) created`, "ok"); await loadAll();
  } catch (e) { say("Could not create the exams. Try a smaller pool size or fewer days.", "err"); }
}

async function liveUpTo() {
  const n = Number($("lvDay").value);
  if (!(n >= 0) || $("lvDay").value === "") return toast("Enter a day number.", "err");
  if (!A.metas.length) return toast("There are no exams yet.", "err");
  try {
    const batch = writeBatch(db);
    A.metas.forEach((m) => batch.update(doc(db, "examMeta", m.id), { status: m.dayNumber <= n ? "live" : "draft" }));
    await batch.commit();
    toast(`Days up to ${n} are Live`, "ok"); await loadAll();
  } catch (e) { toast("Could not update.", "err"); }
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


// ------------------------------------------------------------ CONTENT (practice bank, daily quiz, demo)
const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const shuf = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const toBank = (built) => built.questions.map((q, i) => ({
  id: "p" + (i + 1), subject: q.subject, state: q.state, text: q.text, options: q.options,
  answer: built.answers[q.id], explanation: built.explanations[q.id] || ""
}));
function whyNone(text, built, needed) {
  const rows = parseCSV(text).length;
  const first = built.errors[0] ? " First problem: " + built.errors[0] : "";
  return `Found ${rows} row(s) and ${built.questions.length} valid question(s)${needed ? ", but " + needed + " are needed" : ""}.${first} Check that the file is the question bank CSV with 9 columns: subject, state, question, option A, B, C, D, correct, explanation.`;
}
async function readText(fileId, textId) {
  const f = $(fileId) && $(fileId).files[0];
  return f ? await f.text() : $(textId).value;
}
async function loadBank() {
  const snap = await getDocs(collection(db, "practiceBank"));
  return snap.docs.map((d) => d.data());
}

async function content() {
  $("content").innerHTML = '<div class="card muted">Loading...</div>';
  let banks = [], demoDoc = null, dailyList = [];
  try {
    const [b, dm, dl] = await Promise.all([
      loadBank(), getDoc(doc(db, "demo", "main")),
      getDocs(query(collection(db, "daily"), orderBy("date", "desc"), limit(60)))
    ]);
    banks = b; demoDoc = dm.exists() ? dm.data() : null; dailyList = dl.docs.map((d) => d.data());
  } catch (e) { /* show empty state */ }
  const total = banks.reduce((a, b) => a + (b.questions || []).length, 0);
  const t = istToday();
  $("content").innerHTML = `
    <div class="card"><h3>1. Practice question bank</h3>
      <p class="sub">Subscribers use this for "Practice by subject". Upload the same question-bank CSV you use for exams. Subjects in the file replace the old questions of that subject.</p>
      <div class="warnbox">${total ? banks.map((b) => `${esc(b.subject)}: <b>${(b.questions || []).length}</b>`).join(" &bull; ") : "No practice questions uploaded yet."}</div>
      <label for="pbFile">CSV file</label><input id="pbFile" type="file" accept=".csv,text/csv">
      <label for="pbText">Or paste CSV text</label><textarea id="pbText"></textarea>
      <button class="btn" id="pbGo">Upload practice bank</button></div>

    <div class="card"><h3>2. Daily quiz and current affairs</h3>
      <p class="sub">Users see the quiz of today's date (or the latest one before it). Published days: <b>${dailyList.length}</b>${dailyList[0] ? `, latest ${esc(dailyList[0].date)}` : ""}.</p>
      <h3 style="font-size:15px;margin-top:14px">Auto-create quizzes from the practice bank</h3>
      <div class="grid2"><div><label for="adFrom">Start date</label><input id="adFrom" type="date" value="${t}"></div>
        <div><label for="adDays">Number of days</label><input id="adDays" type="number" min="1" max="60" value="30"></div></div>
      <p class="sub">Each day gets 5 questions: 2 General Awareness, 1 Quantitative, 1 Reasoning, 1 English. Facts you added are kept.</p>
      <button class="btn" id="adGo">Auto-create daily quizzes</button>
      <h3 style="font-size:15px;margin-top:18px">Add current affairs points</h3>
      <p class="sub">One point per line, in this form: <b>2026-12-20 | Your fact text here</b></p>
      <textarea id="cfText" placeholder="2026-12-20 | India launched ...&#10;2026-12-20 | The RBI announced ..."></textarea>
      <button class="btn" id="cfGo">Save current affairs</button>
      <h3 style="font-size:15px;margin-top:18px">Write one day's quiz by hand</h3>
      <label for="dqDate">Date</label><input id="dqDate" type="date" value="${t}">
      <label for="dqText">Questions (CSV, same format)</label><textarea id="dqText"></textarea>
      <button class="btn ghost" id="dqGo">Save this day's quiz</button></div>

    <div class="card"><h3>3. Free demo exam</h3>
      <p class="sub">Shown to users who have not subscribed. After the result they see an "Unlock all 30 days" button. ${demoDoc ? `Current demo: <b>${(demoDoc.questions || []).length}</b> questions.` : "No demo yet."}</p>
      <div class="grid2"><div><label for="dmTitle">Title</label><input id="dmTitle" value="${esc((demoDoc && demoDoc.title) || "SSC Demo Mock")}"></div>
        <div><label for="dmN">Questions</label><input id="dmN" type="number" min="5" max="50" value="10"></div></div>
      <label for="dmFile">CSV file (a big bank is fine, a random mix is picked)</label><input id="dmFile" type="file" accept=".csv,text/csv">
      <label for="dmText">Or paste CSV text</label><textarea id="dmText"></textarea>
      <button class="btn" id="dmGo">Save demo exam</button></div>`;

  $("pbGo").onclick = async () => {
    const text = await readText("pbFile", "pbText");
    if (!text.trim()) return toast("Choose the CSV or paste it.", "err");
    const built = buildQuestions(parseCSV(text));
    if (!built.questions.length) return toast(whyNone(text, built), "err");
    const by = {};
    toBank(built).forEach((q) => { (by[q.subject] = by[q.subject] || []).push(q); });
    const lines = Object.entries(by).map(([s, l]) => `${s}: ${Math.min(l.length, 1200)}`);
    if (!confirm(`Upload to the practice bank?\n\n${lines.join("\n")}\n\n${built.errors.length ? built.errors.length + " row(s) skipped.\n" : ""}Existing questions of these subjects will be replaced.`)) return;
    try {
      const batch = writeBatch(db);
      Object.entries(by).forEach(([s, l]) => batch.set(doc(db, "practiceBank", slug(s)), { subject: s, questions: l.slice(0, 1200), updatedAt: serverTimestamp() }));
      await batch.commit(); toast("Practice bank uploaded", "ok"); content();
    } catch (e) { toast("Upload failed. Try a smaller file.", "err"); }
  };

  $("adGo").onclick = async () => {
    const from = $("adFrom").value, n = Math.min(60, Math.max(1, Number($("adDays").value) || 30));
    if (!from) return toast("Choose a start date.", "err");
    const bank = await loadBank();
    if (!bank.length) return toast("Upload the practice bank first.", "err");
    const by = Object.fromEntries(bank.map((b) => [b.subject, shuf(b.questions || [])]));
    const mix = [["General Awareness", 2], ["Quantitative Aptitude", 1], ["General Intelligence and Reasoning", 1], ["English Comprehension", 1]];
    const all = shuf(bank.flatMap((b) => (b.questions || []).map((q) => ({ ...q, subject: b.subject }))));
    const ptr = {}; let ap = 0;
    const take = (s) => {
      const list = by[s];
      if (list && list.length) { ptr[s] = ptr[s] || 0; const q = list[ptr[s] % list.length]; ptr[s]++; return { ...q, subject: s }; }
      return all[ap++ % all.length];
    };
    if (!confirm(`Create ${n} daily quiz(es) starting ${from}? Quizzes on these dates will be replaced.`)) return;
    try {
      const batch = writeBatch(db);
      const d0 = new Date(from + "T00:00:00Z");
      for (let i = 0; i < n; i++) {
        const date = new Date(d0.getTime() + i * DAY_MS).toISOString().slice(0, 10);
        const quiz = []; mix.forEach(([s, c]) => { for (let k = 0; k < c; k++) quiz.push(take(s)); });
        batch.set(doc(db, "daily", date), { date, quiz: quiz.map((q, j) => ({ id: "d" + (j + 1), subject: q.subject, text: q.text, options: q.options, answer: q.answer, explanation: q.explanation || "" })), updatedAt: serverTimestamp() }, { merge: true });
      }
      await batch.commit(); toast(`${n} daily quizzes created`, "ok"); content();
    } catch (e) { toast("Could not create the quizzes.", "err"); }
  };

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
      const batch = writeBatch(db);
      Object.entries(by).forEach(([date, facts]) => batch.set(doc(db, "daily", date), { date, facts, updatedAt: serverTimestamp() }, { merge: true }));
      await batch.commit(); toast("Current affairs saved", "ok"); content();
    } catch (e) { toast("Could not save.", "err"); }
  };

  $("dqGo").onclick = async () => {
    const date = $("dqDate").value, text = $("dqText").value;
    if (!date || !text.trim()) return toast("Choose a date and paste the questions.", "err");
    const built = buildQuestions(parseCSV(text));
    if (!built.questions.length) return toast(whyNone(text, built), "err");
    try {
      const quiz = toBank(built).map((q, j) => ({ ...q, id: "d" + (j + 1) }));
      await setDoc(doc(db, "daily", date), { date, quiz, updatedAt: serverTimestamp() }, { merge: true });
      toast("Quiz saved", "ok"); content();
    } catch (e) { toast("Could not save.", "err"); }
  };

  $("dmGo").onclick = async () => {
    const text = await readText("dmFile", "dmText");
    if (!text.trim()) return toast("Choose the CSV or paste it.", "err");
    const built = buildQuestions(parseCSV(text));
    const pool = toBank(built).filter((q) => q.state === "ALL");
    const n = Math.min(50, Math.max(5, Number($("dmN").value) || 10));
    if (pool.length < 5) return toast(whyNone(text, built, 5) + (built.questions.length >= 5 ? " Only questions with state ALL (or blank) are used for the demo." : ""), "err");
    // balanced pick: round-robin across subjects
    const by = {}; shuf(pool).forEach((q) => { (by[q.subject] = by[q.subject] || []).push(q); });
    const lists = Object.values(by), picked = [];
    for (let i = 0; picked.length < Math.min(n, pool.length); i++) lists.forEach((l) => { if (l[i] && picked.length < n) picked.push(l[i]); });
    try {
      await setDoc(doc(db, "demo", "main"), {
        title: $("dmTitle").value.trim() || "SSC Demo Mock", marksCorrect: 2, negative: 0.5,
        questions: picked.map((q, j) => ({ ...q, id: "m" + (j + 1) })), updatedAt: serverTimestamp()
      });
      toast(`Demo saved with ${picked.length} questions`, "ok"); content();
    } catch (e) { toast("Could not save the demo.", "err"); }
  };
}
