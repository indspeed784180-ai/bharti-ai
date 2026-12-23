// Pure logic (no Firebase imports) so it can be tested offline.

export const DAY_MS = 86400000;
export const PASS_BONUS = 20; // extra points for each day passed

// Calendar date in India (IST) for a timestamp in milliseconds
export const istDate = (ms) => new Date(ms + 19800000).toISOString().slice(0, 10);

const round2 = (n) => Math.round(n * 100) / 100;

// Has the user's chosen daily exam time arrived on this device?
export function canStartNow(examTime, now = new Date()) {
  const [h, m] = String(examTime || "00:00").split(":").map(Number);
  const mins = now.getHours() * 60 + now.getMinutes();
  return mins >= (h || 0) * 60 + (m || 0);
}

// Work out the state of every exam for one user.
// ctx = { metas, scores, sessions, attemptIds }
// status: passed | pending | inprogress | ready | retry | wait | locked
export function examStates(ctx, now = Date.now()) {
  const metas = [...ctx.metas].sort((a, b) => a.dayNumber - b.dayNumber);
  const attempted = new Set(ctx.attemptIds);
  const scored = new Set(ctx.scores.map((s) => s.id));
  const passedDays = new Set(ctx.scores.filter((s) => s.passed).map((s) => s.dayNumber));
  const today = istDate(now);
  const startedToday = ctx.sessions.some((s) => istDate(s.startedAt) === today);

  return metas.map((meta, i) => {
    const mine = ctx.sessions
      .filter((s) => s.examId === meta.id)
      .sort((a, b) => b.attemptNo - a.attemptNo);
    const last = mine[0] || null;
    let status;
    let reason = null;

    if (passedDays.has(meta.dayNumber)) {
      status = "passed";
    } else if (last) {
      if (!attempted.has(last.id)) {
        const end = last.startedAt + meta.durationMin * 60000;
        if (now < end) status = "inprogress";
        else { status = "retry"; reason = "missed"; }
      } else if (!scored.has(last.id)) {
        status = "pending";
      } else {
        status = "retry"; reason = "failed";
      }
    } else {
      const prevOk = i === 0 || passedDays.has(metas[i - 1].dayNumber);
      status = prevOk ? "ready" : "locked";
    }

    if (status === "retry" && istDate(last.startedAt) === today) status = "wait";
    else if ((status === "ready" || status === "retry") && startedToday) status = "wait";

    return { meta, status, reason, last };
  });
}

// ---------- Free-month reward ----------
export const REWARD_TAG = "FREE-REWARD";
export const REWARD_DAYS = 30;   // clear every exam from Day 1 to this day
export const REWARD_AVG = 80;    // and keep the average score at or above this percent
// Uses each day's best score. Only days 1..REWARD_DAYS count.
export function rewardStatus(scores, need = REWARD_DAYS, minAvg = REWARD_AVG) {
  const best = {};
  (scores || []).forEach((s) => {
    if (!s.passed || !(s.dayNumber >= 1 && s.dayNumber <= need)) return;
    best[s.dayNumber] = Math.max(best[s.dayNumber] ?? 0, Number(s.percent) || 0);
  });
  const days = Object.keys(best).length;
  const avg = days ? Object.values(best).reduce((a, b) => a + b, 0) / days : 0;
  return { need, minAvg, days, avg, eligible: days >= need && avg >= minAvg };
}

// ---------- CSV ----------
export function parseCSV(text) {
  text = String(text || "").replace(/^﻿/, "");
  const rows = [];
  let row = [], field = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

export function csvEscape(v) {
  v = String(v ?? "");
  return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

// Columns: subject, state, question, option A, B, C, D, correct (A-D), explanation
export function buildQuestions(rows) {
  const errors = [], questions = [], answers = {}, explanations = {};
  let start = 0;
  if (rows[0] && /question/i.test(rows[0].join(","))) start = 1;
  for (let r = start; r < rows.length; r++) {
    const [subject, state, text, a, b, c, d, correct, expl] = rows[r].map((x) => (x ?? "").trim());
    const line = r + 1;
    if (!subject || !text || !a || !b || !c || !d) {
      errors.push(`Row ${line}: subject, question and all 4 options are required.`);
      continue;
    }
    let ci = -1;
    if (correct && correct.length === 1) {
      ci = "ABCD".indexOf(correct.toUpperCase());
      if (ci < 0 && /^[1-4]$/.test(correct)) ci = Number(correct) - 1;
    }
    if (ci < 0) {
      errors.push(`Row ${line}: correct answer must be A, B, C or D.`);
      continue;
    }
    const id = "q" + (questions.length + 1);
    questions.push({
      id,
      subject,
      state: !state || state.toUpperCase() === "ALL" ? "ALL" : state,
      text,
      options: [a, b, c, d]
    });
    answers[id] = ci;
    if (expl) explanations[id] = expl;
  }
  return { questions, answers, explanations, errors };
}

// ---------- Per-user paper ----------
// Every user gets a different random paper drawn from the day's question pool.
// The draw is seeded by user + exam, so a retry shows the same paper again.
export function hashStr(s) {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

export function seededRandom(seed) {
  let a = hashStr(seed);
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Options such as "Both A and B" or "None of these" must keep their position
const FIXED_OPT = /\b(all of the above|none of the above|none of these|all of these|both|neither|a and b|b and c|a and c)\b/i;

// Display order of the 4 options for this user: order[k] = original index shown at position k
export function optionOrder(q, seed) {
  const base = [0, 1, 2, 3];
  if (q.options.some((o) => FIXED_OPT.test(o))) return base;
  const r = seededRandom(seed + "|o|" + q.id);
  for (let i = 3; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  return base;
}

export function orderedSubjects(questions, meta) {
  const present = [];
  questions.forEach((q) => { if (!present.includes(q.subject)) present.push(q.subject); });
  const first = (meta && meta.subjectOrder ? meta.subjectOrder : []).filter((s) => present.includes(s));
  return [...first, ...present.filter((s) => !first.includes(s))];
}

// Returns the user's questions in display order, grouped by subject (section)
export function buildPaper({ questions, meta, state, seed }) {
  const eligible = questions.filter((q) => q.state === "ALL" || q.state === state);
  const out = [];
  for (const s of orderedSubjects(eligible, meta)) {
    let list = eligible
      .filter((q) => q.subject === s)
      .sort((a, b) => hashStr(seed + "|s|" + a.id) - hashStr(seed + "|s|" + b.id));
    const quota = meta && meta.quotas ? meta.quotas[s] : 0;
    if (quota) list = list.slice(0, quota);
    out.push(...list);
  }
  return out;
}

// The exact questions an attempt was given (saved with the attempt so edits to the pool cannot change old results)
export function attemptQuestions(questions, attempt, meta) {
  const ids = attempt.responses && attempt.responses._q;
  if (Array.isArray(ids)) {
    const map = new Map(questions.map((q) => [q.id, q]));
    return ids.map((id) => map.get(id)).filter(Boolean);
  }
  return buildPaper({ questions, meta, state: attempt.state, seed: attempt.uid + "|" + attempt.examId });
}

// ---------- Grading ----------
export function gradeAttempt({ meta, questions, answers, attempt }) {
  const qs = attemptQuestions(questions, attempt, meta);
  let correct = 0, wrong = 0;
  const correctMap = {};
  qs.forEach((q) => {
    correctMap[q.id] = answers[q.id];
    const r = attempt.responses ? attempt.responses[q.id] : undefined;
    if (r === undefined || r === null) return;
    if (r === answers[q.id]) correct++; else wrong++;
  });
  const total = qs.length;
  const marks = correct * meta.marksCorrect - wrong * meta.negative;
  const maxMarks = total * meta.marksCorrect;
  const percent = maxMarks > 0 ? (Math.max(0, marks) / maxMarks) * 100 : 0;
  return {
    total,
    correct,
    wrong,
    skipped: total - correct - wrong,
    marks: round2(marks),
    maxMarks,
    percent: round2(percent),
    passed: percent >= meta.passPercent,
    points: Math.max(0, Math.round(marks)),
    correctMap
  };
}

// Points = best marks per day + bonus for every day passed
// Returns total points, number of days passed and a per-day map {day: points}
export function totalPoints(scores) {
  const best = {};
  const passed = new Set();
  for (const s of scores) {
    best[s.dayNumber] = Math.max(best[s.dayNumber] ?? 0, s.points || 0);
    if (s.passed) passed.add(s.dayNumber);
  }
  const days = {};
  let points = 0;
  for (const d of Object.keys(best)) {
    days[d] = best[d] + (passed.has(Number(d)) ? PASS_BONUS : 0);
    points += days[d];
  }
  return { points, daysPassed: passed.size, days };
}
