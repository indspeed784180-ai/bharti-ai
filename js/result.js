import { requireLogin } from "./auth.js";
import { ensureScore } from "./grade.js";
import { gradeAttempt, attemptQuestions, optionOrder, PASS_BONUS, localize, explFor, dispDay, isAssam } from "./logic.js";
import { getLang, setLang, langBtnLabel } from "./lang.js";
import { esc } from "./ui.js";
import { db, doc, getDoc } from "./fb.js";
import { toggleSaved, isSaved, reportQuestion } from "./saved.js";

let UID = null, PROFILE = null;

const screen = document.getElementById("screen");
const sid = new URLSearchParams(location.search).get("s");

requireLogin(async (user, profile) => {
  UID = user.uid; PROFILE = profile || {};
  if (!sid || !sid.startsWith(user.uid + "_")) { location.href = "dashboard.html"; return; }
  try {
    const attemptSnap = await getDoc(doc(db, "attempts", sid));
    if (!attemptSnap.exists()) { location.href = "dashboard.html"; return; }
    const attempt = attemptSnap.data();
    const mS = await getDoc(doc(db, "examMeta", attempt.examId));
    if (!mS.exists()) { location.href = "dashboard.html"; return; }
    const meta = mS.data();
    const globalMs = meta.resultReleaseAt && typeof meta.resultReleaseAt.toMillis === "function" ? meta.resultReleaseAt.toMillis() : 0;
    const submittedMs = attempt.submittedAt && typeof attempt.submittedAt.toMillis === "function" ? attempt.submittedAt.toMillis() : Date.now();
    const delayMs = Math.max(1, Number(meta.individualDelayMinutes || 60)) * 60000;
    const mode = meta.resultMode || "hybrid";
    const releaseMs = mode === "individual" ? submittedMs + delayMs
      : (globalMs && submittedMs < globalMs ? globalMs : submittedMs + delayMs);
    if (Date.now() < releaseMs) {
      const releaseText = new Date(releaseMs).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
      screen.innerHTML = `<div class="topbar"><a class="btn sm ghost" href="dashboard.html">&larr; Home</a><div class="logo"><i class="mark"></i>BHARTI <span>AI</span></div></div><div class="card" style="text-align:center"><h2>Result Pending</h2><p class="sub">Your exam has been submitted successfully. Your result will be available at:</p><h3>${releaseText}</h3><p class="sub">Please return after the result is released.</p><a class="btn" href="dashboard.html">Back to home</a></div>`;
      return;
    }
    const score = await ensureScore(user.uid, sid);
    if (!score) { screen.innerHTML = '<div class="card"><h3>Your result is being prepared</h3><p class="sub">Please check again in a moment.</p><a class="btn" href="dashboard.html">Back to home</a></div>'; return; }

    const [qS, kS] = await Promise.all([
      getDoc(doc(db, "examQ", attempt.examId)),
      getDoc(doc(db, "examKeys", attempt.examId))
    ]);
    const qs = attemptQuestions(qS.data().questions, attempt, meta);
    const keys = kS.data().answers;
    const expl = kS.data().explanations || {};
    const explAs = kS.data().explanationsAs || {};
    const g = gradeAttempt({ meta, questions: qS.data().questions, answers: keys, attempt });
    show({ score, meta, qs, keys, expl, explAs, attempt, g });
  } catch (e) {
    screen.innerHTML = '<div class="card">Could not load the result. <a href="dashboard.html">Back to home</a></div>';
  }
});

function show({ score, meta, qs, keys, expl, explAs, attempt, g }) {
  const ok = score.passed;
  const col = ok ? "var(--ok)" : "var(--danger)";
  const pct = Math.round(score.percent);

  // Subject-wise breakdown
  const by = {};
  qs.forEach((q) => {
    const r = attempt.responses ? attempt.responses[q.id] : undefined;
    const s = (by[q.subject] = by[q.subject] || { total: 0, correct: 0, wrong: 0 });
    s.total++;
    if (r === undefined || r === null) return;
    if (r === keys[q.id]) s.correct++; else s.wrong++;
  });
  const acc = (k) => (by[k].total ? Math.round((by[k].correct / by[k].total) * 100) : 0);
  const rows = Object.keys(by).map((k) => `<tr><td>${esc(k)}</td><td>${by[k].correct}/${by[k].total}</td><td>${by[k].wrong}</td>
    <td>${by[k].total - by[k].correct - by[k].wrong}</td><td><b>${acc(k)}%</b></td></tr>`).join("");
  const order = Object.keys(by).sort((a, b) => acc(a) - acc(b));
  const weak = order[0], strong = order[order.length - 1];
  const tips = order.length > 1 && acc(weak) < 100
    ? `<div class="card"><h3>Where to improve</h3>
        <p class="sub">Your weakest subject was <b>${esc(weak)}</b> (${acc(weak)}% correct). Your strongest was <b>${esc(strong)}</b> (${acc(strong)}%).</p>
        <p class="sub">Practice <b>${esc(weak)}</b> for 10 minutes today, then read the explanations of the questions you got wrong below.</p>
        <a class="btn" href="practice.html?m=practice">Practice now</a></div>` : "";

  const next = ok
    ? "You passed. The next day's exam opens tomorrow."
    : "You did not reach the pass mark. You can retry this exam tomorrow, and the next day unlocks after you pass.";

  screen.innerHTML = `
    <div class="topbar"><a class="btn sm ghost" href="dashboard.html">&larr; Home</a><div class="logo"><i class="mark"></i>BHARTI <span>AI</span></div></div>
    <div class="card" style="text-align:center">
      <div class="muted small">Day ${dispDay(meta.dayNumber)} &bull; Attempt ${score.attemptNo}</div>
      <div class="ring" style="background:conic-gradient(${col} ${pct * 3.6}deg, #1b2540 0)"><div><b>${pct}%</b><span>${ok ? "PASSED" : "NOT PASSED"}</span></div></div>
      <div><b>${score.marks}</b> / ${score.maxMarks} marks</div>
      <div class="muted small" style="margin-top:4px">${ok ? `+${score.points} points + ${PASS_BONUS} pass bonus` : `+${score.points} points`}</div>
      <p class="sub" style="margin-top:12px">${next}</p>
    </div>
    <div class="grid3">
      <div class="stat"><b style="color:var(--ok)">${score.correct}</b><span>Correct</span></div>
      <div class="stat"><b style="color:var(--danger)">${score.wrong}</b><span>Wrong</span></div>
      <div class="stat"><b>${score.skipped}</b><span>Skipped</span></div>
    </div>
    <div class="card"><h3>Subject-wise</h3>
      <table class="t"><tr><th>Subject</th><th>Correct</th><th>Wrong</th><th>Skipped</th><th>Accuracy</th></tr>${rows}</table></div>
    ${tips}
    <div class="card"><h3>Share your result</h3><p class="sub">Make a picture of your score and share it with friends.</p>
      <button class="btn" id="shareBtn">Share my result</button></div>
    <div class="card"><h3>Review your answers</h3>
      ${isAssam(PROFILE) ? `<button class="mini" id="rlang" style="margin-bottom:8px">${langBtnLabel(PROFILE)}</button>` : ""}
      <div class="fchips" id="fc"><button class="active" data-f="all">All</button><button data-f="wrong">Wrong</button>
      <button data-f="skipped">Skipped</button><button data-f="correct">Correct</button></div>
      <div id="rev"></div></div>
    <a class="btn" href="dashboard.html">Back to home</a>`;

  const draw = (f) => {
    const lang = getLang(PROFILE);
    document.getElementById("rev").innerHTML = qs.map((q0, i) => {
      const q = localize(q0, lang);
      const r = attempt.responses ? attempt.responses[q.id] : undefined;
      const status = r === undefined || r === null ? "skipped" : r === keys[q.id] ? "correct" : "wrong";
      if (f !== "all" && f !== status) return "";
      const ord = optionOrder(q0, attempt.uid + "|" + attempt.examId);
      const opts = ord.map((j, k) => {
        const cls = j === keys[q.id] ? "right" : j === r ? "wrong" : "";
        return `<div class="opt ${cls}" style="cursor:default"><span class="l">${"ABCD"[k]}</span><span>${esc(q.options[j])}</span></div>`;
      }).join("");
      return `<div class="review"><div class="qhead"><span>Q${i + 1} &bull; ${esc(q.subject)}</span>
        <span class="chip ${status === "correct" ? "ok" : status === "wrong" ? "bad" : ""}">${status}</span></div>
        <div class="qtext" style="font-size:16px">${esc(q.text)}</div>${opts}
        ${explFor(q.id, expl, explAs, lang) ? `<div class="expl"><b>Explanation:</b> ${esc(explFor(q.id, expl, explAs, lang))}</div>` : ""}
        <div class="rowbtns"><button class="mini" data-sv="${i}">${isSaved(UID, attempt.examId + ":" + q.id) ? "Saved (tap to remove)" : "Save question"}</button>
        <button class="mini" data-rp="${i}">Report a mistake</button></div></div>`;
    }).join("") || '<p class="sub">Nothing to show here.</p>';
    const mk = (i) => ({ id: attempt.examId + ":" + qs[i].id, subject: qs[i].subject, text: qs[i].text, options: qs[i].options, answer: keys[qs[i].id], explanation: expl[qs[i].id] || "" });
    document.querySelectorAll("[data-sv]").forEach((b) => b.onclick = () => { const on = toggleSaved(UID, mk(Number(b.dataset.sv))); b.textContent = on ? "Saved (tap to remove)" : "Save question"; });
    document.querySelectorAll("[data-rp]").forEach((b) => b.onclick = () => reportQuestion(UID, PROFILE, mk(Number(b.dataset.rp)), attempt.examId));
  };
  let curF = "all";
  draw(curF);
  const rl = document.getElementById("rlang");
  if (rl) rl.onclick = () => { setLang(getLang(PROFILE) === "as" ? "en" : "as"); rl.textContent = langBtnLabel(PROFILE); draw(curF); };
  document.getElementById("shareBtn").onclick = () => shareCard({ score, meta, name: PROFILE.name });
  document.querySelectorAll("#fc button").forEach((b) => b.onclick = () => {
    document.querySelectorAll("#fc button").forEach((x) => x.classList.toggle("active", x === b));
    curF = b.dataset.f; draw(curF);
  });
}


// A square picture of the result that can be shared on WhatsApp and other apps
async function shareCard({ score, meta, name }) {
  const btn = document.getElementById("shareBtn"); btn.disabled = true;
  try {
    const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d");
    const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#0b1d44"); g.addColorStop(1, "#050a1c");
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = "#ff9933"; x.fillRect(0, 0, W / 3, 12); x.fillStyle = "#ffffff"; x.fillRect(W / 3, 0, W / 3, 12); x.fillStyle = "#138808"; x.fillRect((2 * W) / 3, 0, W / 3, 12);
    await new Promise((res) => { const im = new Image(); im.onload = () => { x.drawImage(im, W / 2 - 110, 70, 220, 220); res(); }; im.onerror = res; im.src = "logo.png"; });
    const ok = score.passed, pct = Math.round(score.percent), F = "system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
    x.textAlign = "center";
    x.fillStyle = "#f6b93b"; x.font = `800 54px ${F}`; x.fillText("BHARTI AI", W / 2, 350);
    x.fillStyle = "#9fb0d3"; x.font = `500 40px ${F}`; x.fillText(`Day ${dispDay(meta.dayNumber)} mock exam`, W / 2, 420);
    x.lineWidth = 34; x.strokeStyle = "#1b2a4d"; x.beginPath(); x.arc(W / 2, 750, 230, 0, Math.PI * 2); x.stroke();
    x.strokeStyle = ok ? "#3ecf8e" : "#ff6b6b"; x.lineCap = "round"; x.beginPath(); x.arc(W / 2, 750, 230, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * pct) / 100); x.stroke();
    x.fillStyle = "#ffffff"; x.font = `800 150px ${F}`; x.fillText(pct + "%", W / 2, 790);
    x.fillStyle = ok ? "#3ecf8e" : "#ff6b6b"; x.font = `700 44px ${F}`; x.fillText(ok ? "PASSED" : "KEEP GOING", W / 2, 860);
    x.fillStyle = "#ffffff"; x.font = `600 46px ${F}`; x.fillText(`${score.correct} correct  |  ${score.wrong} wrong  |  ${score.skipped} skipped`, W / 2, 1100);
    x.fillStyle = "#9fb0d3"; x.font = `500 38px ${F}`; x.fillText(`${score.marks} / ${score.maxMarks} marks`, W / 2, 1165);
    x.fillStyle = "#f6b93b"; x.font = `600 40px ${F}`; x.fillText("Practice daily SSC exams on Bharti AI", W / 2, 1270);
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    const file = new File([blob], "bharti-ai-result.png", { type: "image/png" });
    const text = `I scored ${pct}% in Day ${dispDay(meta.dayNumber)} on Bharti AI. Try the daily SSC exams: ${new URL("index.html", location.href).href}`;
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], text });
    else {
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "bharti-ai-result.png";
      document.body.appendChild(a); a.click(); a.remove();
    }
  } catch (e) { /* share cancelled */ }
  btn.disabled = false;
}
