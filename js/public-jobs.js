// Open Assam vacancies on the public study pages (no login). Shows nothing if there are none.
import { db, collection, getDocs } from "./fb.js";
import { esc } from "./ui.js";

const box = document.getElementById("jobs");
(async () => {
  if (!box) return;
  try {
    const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const list = (await getDocs(collection(db, "jobs"))).docs.map((d) => d.data())
      .filter((j) => !j.lastDate || j.lastDate >= today)
      .sort((a, b) => String(a.lastDate || "9999").localeCompare(String(b.lastDate || "9999"))).slice(0, 5);
    if (!list.length) return;
    box.innerHTML = `<div class="card job-glow"><b class="jobhead">Assam job vacancies</b>${list.map((j) => `
      <div style="margin-top:12px"><b>${esc(j.title)}</b>${j.lastDate ? `<div class="muted small">Last date: ${esc(j.lastDate)}</div>` : ""}
      ${/^https?:\/\//i.test(j.applyUrl || "") ? `<a target="_blank" rel="noopener" href="${esc(j.applyUrl)}">Apply on official website</a>` : ""}</div>`).join("")}
      <p class="muted small" style="margin:12px 0 0">Bharti AI is not a government website. Read the official notification before you apply.</p></div>`;
  } catch (e) { /* the article works without it */ }
})();
