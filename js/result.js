import { requireLogin } from "./auth.js";
import { ensureScore } from "./grade.js";
import { gradeAttempt, attemptQuestions, optionOrder, PASS_BONUS } from "./logic.js";
import { esc } from "./ui.js";
import { db, doc, getDoc } from "./fb.js";

const screen = document.getElementById("screen");
const sid = new URLSearchParams(location.search).get("s");

requireLogin(async (user, profile) => {
  if (!sid || !sid.startsWith(user.uid + "_")) { location.href = "dashboard.html"; return; }
  try {
    const attemptSnap = await getDoc(doc(db, "attempts", sid));
    if (!attemptSnap.exists()) { location.href = "dashboard.html"; return; }
    const attempt = attemptSnap.data();
    const score = await ensureScore(user.uid, sid);
    if (!score) { screen.innerHTML = '<div class="card"><h3>Your result is being prepared</h3><p class="sub">Please check again in a moment.</p><a class="btn" href="dashboard.html">Back to home</a></div>'; return; }

    const [mS, qS, kS] = await Promise.all([
      getDoc(doc(db, "examMeta", attempt.examId)),
      getDoc(doc(db, "examQ", attempt.examId)),
      getDoc(doc(db, "examKeys", attempt.examId))
    ]);
    const meta = mS.data();
    const qs = attemptQuestions(qS.data().questions, attempt, meta);
    const keys = kS.data().answers;
    const expl = kS.data().explanations || {};
    const g = gradeAttempt({ meta, questions: qS.data().questions, answers: keys, attempt });
    show({ score, meta, qs, keys, expl, attempt, g });
  } catch (e) {
    screen.innerHTML = '<div class="card">Could not load the result. <a href="dashboard.html">Back to home</a></div>';
  }
});

function show({ score, meta, qs, keys, expl, attempt, g }) {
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
  const rows = Object.keys(by).map((k) => `<tr><td>${esc(k)}</td><td>${by[k].correct}/${by[k].total}</td><td>${by[k].wrong}</td>
    <td>${by[k].total - by[k].correct - by[k].wrong}</td></tr>`).join("");

  const next = ok
    ? "You passed. The next day's exam opens tomorrow."
    : "You did not reach the pass mark. You can retry this exam tomorrow, and the next day unlocks after you pass.";

  screen.innerHTML = `
    <div class="topbar"><a class="btn sm ghost" href="dashboard.html">&larr; Home</a><div class="logo"><i class="mark"></i>BHARTI <span>AI</span></div></div>
    <div class="card" style="text-align:center">
      <div class="muted small">Day ${meta.dayNumber} &bull; Attempt ${score.attemptNo}</div>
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
      <table class="t"><tr><th>Subject</th><th>Correct</th><th>Wrong</th><th>Skipped</th></tr>${rows}</table></div>
    <div class="card"><h3>Review your answers</h3>
      <div class="fchips" id="fc"><button class="active" data-f="all">All</button><button data-f="wrong">Wrong</button>
      <button data-f="skipped">Skipped</button><button data-f="correct">Correct</button></div>
      <div id="rev"></div></div>
    <a class="btn" href="dashboard.html">Back to home</a>`;

  const draw = (f) => {
    document.getElementById("rev").innerHTML = qs.map((q, i) => {
      const r = attempt.responses ? attempt.responses[q.id] : undefined;
      const status = r === undefined || r === null ? "skipped" : r === keys[q.id] ? "correct" : "wrong";
      if (f !== "all" && f !== status) return "";
      const ord = optionOrder(q, attempt.uid + "|" + attempt.examId);
      const opts = ord.map((j, k) => {
        const cls = j === keys[q.id] ? "right" : j === r ? "wrong" : "";
        return `<div class="opt ${cls}" style="cursor:default"><span class="l">${"ABCD"[k]}</span><span>${esc(q.options[j])}</span></div>`;
      }).join("");
      return `<div class="review"><div class="qhead"><span>Q${i + 1} &bull; ${esc(q.subject)}</span>
        <span class="chip ${status === "correct" ? "ok" : status === "wrong" ? "bad" : ""}">${status}</span></div>
        <div class="qtext" style="font-size:16px">${esc(q.text)}</div>${opts}
        ${expl[q.id] ? `<div class="expl"><b>Explanation:</b> ${esc(expl[q.id])}</div>` : ""}</div>`;
    }).join("") || '<p class="sub">Nothing to show here.</p>';
  };
  draw("all");
  document.querySelectorAll("#fc button").forEach((b) => b.onclick = () => {
    document.querySelectorAll("#fc button").forEach((x) => x.classList.toggle("active", x === b));
    draw(b.dataset.f);
  });
}
