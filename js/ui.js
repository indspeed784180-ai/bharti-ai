// Small UI helpers shared by all pages

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function toast(msg, kind = "") {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = "toast show " + kind;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.className = "toast " + kind; }, Math.max(3200, msg.length * 70));
}

export const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "";

export const fmtDate = (ms) =>
  ms ? new Date(ms).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-";

export const fmtDateTime = (ms) =>
  ms
    ? new Date(ms).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
    : "-";

export const daysLeft = (ms) => Math.max(0, Math.ceil((ms - Date.now()) / 86400000));

export const tsMs = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : null);

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied", "ok");
  } catch (e) {
    toast("Could not copy. Please copy it manually.", "err");
  }
}

// Installable app: register the service worker and keep the install prompt for the Account page
try {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); window.__bi = e; });
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register(new URL("../sw.js", import.meta.url).href).catch(() => {});
  }
} catch (e) { /* not supported */ }

// App-style replacement for the browser prompt(). Resolves to the typed text, or null if cancelled.
export function askText(title, placeholder = "") {
  return new Promise((done) => {
    const o = document.createElement("div");
    o.className = "overlay";
    o.innerHTML = `<div class="sheet"><h3>${esc(title)}</h3><textarea maxlength="300" placeholder="${esc(placeholder)}"></textarea>
      <button class="btn" data-ok>Send</button><button class="btn ghost" data-no>Cancel</button></div>`;
    const end = (v) => { o.remove(); done(v); };
    o.addEventListener("click", (e) => { if (e.target === o || e.target.closest("[data-no]")) end(null); });
    o.querySelector("[data-ok]").onclick = () => end(o.querySelector("textarea").value.trim());
    document.body.appendChild(o);
  });
}

// Short confetti burst for a passed exam
export function celebrate() {
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = document.createElement("div");
  box.className = "confetti";
  const colors = ["#ff9933", "#ffffff", "#138808", "#f6b93b", "#3ecf8e"];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement("i");
    p.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-delay:${Math.random() * 0.7}s;animation-duration:${2 + Math.random() * 1.5}s`;
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4500);
}

// Picture of a figure question. SVG code is shown as an image, so it can never run scripts.
export function figure(q) {
  const i = q && q.img;
  if (!i) return "";
  const src = i.startsWith("<svg") ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(i) : i.startsWith("https://") ? i : "";
  return src ? `<img class="qimg" alt="Question figure" src="${esc(src)}">` : "";
}
