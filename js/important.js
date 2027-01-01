// Daily important questions: 3 free, 5 for premium, in English, Hindi and Assamese
import { db, doc, getDoc } from "./fb.js";
import { esc, copyText } from "./ui.js";
import { showAd } from "./ads.js";

const LANG = { en: "English", hi: "हिन्दी", as: "অসমীয়া" };
const WORD = { en: ["Answer", "Explanation"], hi: ["उत्तर", "व्याख्या"], as: ["উত্তৰ", "ব্যাখ্যা"] };
const get = () => { try { const l = localStorage.getItem("bharti_imp_lang"); return LANG[l] ? l : "en"; } catch (e) { return "en"; } };

export async function important(screen, top, premium, settings) {
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  let list = [];
  try { const s = await getDoc(doc(db, "daily", today)); list = (s.exists() && s.data().important) || []; } catch (e) { /* use the built-in set */ }
  if (!list.length) {
    const days = await (await fetch("data/important.json")).json();
    list = days[Math.floor(Date.parse(today) / 86400000) % days.length];
  }
  list = list.slice(0, premium ? 5 : 3);
  let lang = get();
  const of = (item) => item[lang] || item.en;
  const text = (item, i) => { const x = of(item), w = WORD[item[lang] ? lang : "en"]; return `Q${i + 1}. ${x.q}\n${w[0]}: ${x.a}${x.e ? `\n${w[1]}: ${x.e}` : ""}`; };
  const draw = () => {
    screen.innerHTML = `${top}<div class="page-title">Important questions</div>
      <div class="muted small" style="margin:-8px 0 12px">Today &bull; ${esc(today)}</div>
      <div class="seg">${Object.entries(LANG).map(([k, v]) => `<button data-l="${k}" class="${k === lang ? "on" : ""}">${v}</button>`).join("")}</div>
      ${list.map((item, i) => { const x = of(item), w = WORD[item[lang] ? lang : "en"]; return `<div class="card"><div class="qtext" style="margin-top:0">Q${i + 1}. ${esc(x.q)}</div>
        <p style="margin:8px 0;color:var(--ok)"><b>${w[0]}: ${esc(x.a)}</b></p>
        ${x.e ? `<p class="sub" style="margin:0 0 10px"><b>${w[1]}:</b> ${esc(x.e)}</p>` : ""}
        <button class="btn ghost" data-c="${i}">Copy</button></div>`; }).join("")}
      <button class="btn" id="all">Copy all for my notebook</button>
      ${premium ? "" : '<div class="card gold"><p class="sub">Premium members get 5 important questions every day.</p><a class="btn" href="dashboard.html#account">See premium</a></div>'}`;
    screen.querySelectorAll("[data-l]").forEach((b) => b.onclick = () => { lang = b.dataset.l; try { localStorage.setItem("bharti_imp_lang", lang); } catch (e) { /* ignore */ } draw(); });
    screen.querySelectorAll("[data-c]").forEach((b) => b.onclick = () => copyText(text(list[b.dataset.c], Number(b.dataset.c))));
    document.getElementById("all").onclick = () => copyText(list.map(text).join("\n\n"));
    showAd(screen, settings, premium);
  };
  draw();
}
