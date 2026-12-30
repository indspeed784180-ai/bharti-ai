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

// Exam time set by the admin for one exam (0 = no fixed time)
export const openAtMs = (meta) => {
  const t = meta && meta.openAt;
  return t ? (t.toMillis ? t.toMillis() : Number(t) || 0) : 0;
};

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
    } else if (openAtMs(meta)) {
      // a timed exam opens for everyone at its time, whatever happened on earlier days
      status = now >= openAtMs(meta) ? "ready" : "scheduled";
    } else {
      const prevOk = i === 0 || passedDays.has(metas[i - 1].dayNumber);
      status = prevOk ? "ready" : "locked";
    }

    if (status === "retry" && istDate(last.startedAt) === today) status = "wait";
    else if ((status === "retry" || (status === "ready" && !openAtMs(meta))) && startedToday) status = "wait";

    return { meta, status, reason, last };
  });
}


// ---------- Exam tracks and question language ----------
// Every track has its own block of day numbers, so scores, points and unlocking never mix between tracks:
// SSC = 1..99, ADRE Grade III = 101..130, ADRE Grade IV = 201..230, Assam Police = 301..330.
export const TRACKS = {
  ssc:    { id: "ssc",    name: "SSC",                 offset: 0 },
  adre3:  { id: "adre3",  name: "ADRE Grade III",      offset: 100 },
  adre4:  { id: "adre4",  name: "ADRE Grade IV",       offset: 200 },
  police: { id: "police", name: "Assam Police",        offset: 300 }
};
export const TRACK_IDS = Object.keys(TRACKS);
export const trackOfDay = (n) => TRACK_IDS[Math.floor((Number(n) || 0) / 100)] || "ssc";
export const trackOfMeta = (m) => (m && m.track && TRACKS[m.track] ? m.track : trackOfDay(m && m.dayNumber));
export const dispDay = (n) => (Number(n) >= 100 ? Number(n) % 100 : Number(n));
export const isAssam = (p) => !!p && p.state === "Assam";
// The tracks this user may see. Assam tracks are only for users whose state is Assam.
export const tracksFor = (p) => (isAssam(p) ? TRACK_IDS : ["ssc"]);

// The part of the user's data that belongs to one track. Each track unlocks its own days and has its own "one exam a day" limit.
export function trackCtx(ctx, track) {
  const inTrack = (x) => trackOfDay(x.dayNumber) === track;
  return {
    ...ctx,
    metas: ctx.metas.filter((m) => trackOfMeta(m) === track),
    scores: ctx.scores.filter(inTrack),
    sessions: ctx.sessions.filter(inTrack)
  };
}

export const LANGS = { en: "English", as: "অসমীয়া", hi: "हिन्दी" };
// Returns the question in the chosen language. Falls back to English when there is no translation.
export function localize(q, lang) {
  const t = lang !== "en" && q ? q[lang] : null;
  if (!t || !t.t || !Array.isArray(t.o) || t.o.length !== 4) return q;
  return { ...q, text: t.t, options: t.o, explanation: t.e || q.explanation };
}
export const explFor = (id, expl, explAs, lang, explHi) =>
  (lang === "as" && explAs && explAs[id]) || (lang === "hi" && explHi && explHi[id]) || (expl && expl[id]) || "";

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

// ---------- Streak, weekly points, badges ----------
const msOf = (x) => (x && typeof x.toMillis === "function" ? x.toMillis() : typeof x === "number" ? x : null);
// Consecutive IST days on which the user started an exam. A streak stays alive until the end of the next day.
export function streakInfo(sessions, now = Date.now()) {
  const days = [...new Set((sessions || []).map((s) => istDate(msOf(s.startedAt) || 0)))].sort();
  if (!days.length) return { current: 0, best: 0, today: false };
  const toN = (d) => Math.round(Date.parse(d + "T00:00:00Z") / DAY_MS);
  let best = 1, run = 1;
  for (let i = 1; i < days.length; i++) { run = toN(days[i]) - toN(days[i - 1]) === 1 ? run + 1 : 1; best = Math.max(best, run); }
  const today = istDate(now), last = days[days.length - 1];
  const gap = toN(today) - toN(last);
  const today_ = last === today;
  return { current: gap <= 1 ? run : 0, best, today: today_ };
}
// Monday 00:00 India time of the week that contains `now`, as a UTC millisecond value
export function weekStartMs(now = Date.now()) {
  const ist = new Date(now + 19800000);
  const dow = (ist.getUTCDay() + 6) % 7;
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - dow) - 19800000;
}
export const weekKey = (now = Date.now()) => istDate(weekStartMs(now) + 3600000);
export function weeklyPoints(scores, now = Date.now()) {
  const from = weekStartMs(now);
  return totalPoints((scores || []).filter((s) => (msOf(s.gradedAt) || 0) >= from)).points;
}
export const BADGES = [
  { id: "first", icon: "🚀", name: "First exam" },
  { id: "s3", icon: "🔥", name: "3-day streak" },
  { id: "s7", icon: "⚡", name: "7-day streak" },
  { id: "c5", icon: "🎯", name: "5 days cleared" },
  { id: "c15", icon: "🏅", name: "15 days cleared" },
  { id: "c30", icon: "🏆", name: "Champion" },
  { id: "p90", icon: "⭐", name: "Scored 90%+" },
  { id: "a80", icon: "💎", name: "80% average" }
];
export function earnedBadges({ scores, sessions }) {
  const st = streakInfo(sessions);
  const t = totalPoints(scores || []);
  const bestPct = (scores || []).reduce((a, s) => Math.max(a, s.percent || 0), 0);
  const r = rewardStatus(scores || []);
  const on = {
    first: (sessions || []).length > 0, s3: st.best >= 3, s7: st.best >= 7,
    c5: t.daysPassed >= 5, c15: t.daysPassed >= 15, c30: t.daysPassed >= 30,
    p90: bestPct >= 90, a80: r.days >= 5 && r.avg >= 80
  };
  return BADGES.map((b) => ({ ...b, on: !!on[b.id] }));
}

// When the result and answers open. Must match resultIsReleased() in firestore.rules
// settings.resultMinutes = daily result time as minutes after midnight IST (null = no fixed time)
// settings.resultDelayMin = wait for late submissions (and for everyone when there is no fixed time)
export function releaseAtMs(meta, submittedMs, settings) {
  const s = settings || {};
  let at = submittedMs + (s.resultDelayMin ?? 60) * 60000;
  if (typeof s.resultMinutes === "number" && s.resultMinutes >= 0) {
    const dayStart = Date.parse(istDate(submittedMs) + "T00:00:00+05:30");
    const daily = dayStart + s.resultMinutes * 60000;
    if (submittedMs < daily) at = daily;
  }
  // "Result now" button on one exam
  const now = meta && meta.resultReleaseAt && meta.resultReleaseAt.toMillis ? meta.resultReleaseAt.toMillis() : 0;
  if (now && submittedMs < now) at = Math.min(at, now);
  return at;
}

// ---------- My Mistakes and subject progress ----------
// records: one per question per submitted exam attempt. Only the newest attempt of each question counts.
export function latestAnswers(records) {
  const last = new Map();
  for (const r of records) {
    const old = last.get(r.id);
    if (!old || r.attemptNo > old.attemptNo) last.set(r.id, r);
  }
  return [...last.values()];
}
export const fixKey = (r) => r.id + ":" + r.attemptNo;
export const mistakesOf = (records, fixed) =>
  latestAnswers(records).filter((r) => r.picked !== null && r.picked !== r.answer && !fixed.has(fixKey(r)));
export function subjectStats(records) {
  const by = {};
  for (const r of latestAnswers(records)) {
    const s = (by[r.subject] = by[r.subject] || { subject: r.subject, total: 0, correct: 0, wrong: 0 });
    s.total++;
    if (r.picked === null) continue;
    if (r.picked === r.answer) s.correct++; else s.wrong++;
  }
  return Object.values(by).map((s) => ({ ...s, accuracy: Math.round((s.correct / s.total) * 100) })).sort((a, b) => a.accuracy - b.accuracy);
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

// Columns: subject, state, question, option A, B, C, D, correct (A-D), explanation,
// then optional: Assamese question, Assamese A, B, C, D, Assamese explanation,
// course (ignored), image (SVG code or https link), Hindi question, Hindi A, B, C, D, Hindi explanation
export function buildQuestions(rows) {
  const errors = [], questions = [], answers = {}, explanations = {}, explAs = {}, explHi = {};
  let start = 0;
  if (rows[0] && /question/i.test(rows[0].join(","))) start = 1;
  for (let r = start; r < rows.length; r++) {
    const [subject, state, text, a, b, c, d, correct, expl, asT, asA, asB, asC, asD, asE, , img, hiT, hiA, hiB, hiC, hiD, hiE] = rows[r].map((x) => (x ?? "").trim());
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
    const q = {
      id,
      subject,
      state: !state || state.toUpperCase() === "ALL" ? "ALL" : state,
      text,
      options: [a, b, c, d]
    };
    // Optional Assamese version (columns 10 to 15). It is used only when the question and all 4 options are filled in.
    if (asT && asA && asB && asC && asD) q.as = { t: asT, o: [asA, asB, asC, asD] };
    if (img && (img.startsWith("<svg") || img.startsWith("https://"))) q.img = img;
    if (hiT && hiA && hiB && hiC && hiD) q.hi = { t: hiT, o: [hiA, hiB, hiC, hiD] };
    questions.push(q);
    answers[id] = ci;
    if (expl) explanations[id] = expl;
    if (asE && q.as) explAs[id] = asE;
    if (hiE && q.hi) explHi[id] = hiE;
  }
  return { questions, answers, explanations, explAs, explHi, errors };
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
  if (q.img || q.options.some((o) => FIXED_OPT.test(o))) return base;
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
