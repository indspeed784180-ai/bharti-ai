// Question language and exam track choice. Both are stored on this device only.
// Assamese and the Assam exam tracks are offered only to users whose state is Assam.
// Hindi is offered to everyone when the questions on screen have a Hindi version.
import { isAssam, TRACKS, tracksFor, LANGS } from "./logic.js";

const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };

export const langList = (p, qs) => ["en", ...(isAssam(p) ? ["as"] : []), ...((qs || []).some((q) => q && q.hi) ? ["hi"] : [])];
export const getLang = (p, qs) => { const l = get("bharti_lang"); return langList(p, qs).includes(l) ? l : "en"; };
const following = (p, qs) => { const l = langList(p, qs); return l[(l.indexOf(getLang(p, qs)) + 1) % l.length]; };
export const nextLang = (p, qs) => put("bharti_lang", following(p, qs));
export const langBtnLabel = (p, qs) => LANGS[following(p, qs)];

export function getTrack(p, uid) {
  const t = get("bharti_track_" + uid);
  return t && tracksFor(p).includes(t) ? t : "ssc";
}
export const setTrack = (uid, t) => put("bharti_track_" + uid, t);
export const trackName = (id) => (TRACKS[id] ? TRACKS[id].name : "SSC");
