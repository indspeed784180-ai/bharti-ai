// Ads for users without premium. Nothing loads until the AdSense IDs are saved in Admin > Settings.
export function showAd(box, settings, premium) {
  const client = String((settings && settings.adClient) || ""), slot = String((settings && settings.adSlot) || "");
  if (premium || !box || !/^ca-pub-\d+$/.test(client) || !/^\d+$/.test(slot)) return;
  if (!document.getElementById("adsjs")) {
    const s = document.createElement("script");
    s.id = "adsjs"; s.async = true; s.crossOrigin = "anonymous";
    s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + client;
    document.head.appendChild(s);
  }
  const d = document.createElement("div");
  d.style.margin = "18px 0";
  d.innerHTML = `<div class="muted small">Advertisement</div><ins class="adsbygoogle" style="display:block" data-ad-client="${client}" data-ad-slot="${slot}" data-ad-format="auto" data-full-width-responsive="true"></ins>`;
  box.appendChild(d);
  try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* blocked */ }
}
