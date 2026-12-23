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
