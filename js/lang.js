// Question language and exam track choice. Both are stored on this device only.
// Assamese and the Assam exam tracks are offered only to users whose state is Assam.
import { isAssam, TRACKS, tracksFor } from "./logic.js";

const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };

export const canAssamese = (p) => isAssam(p);
export const getLang = (p) => (isAssam(p) && get("bharti_lang") === "as" ? "as" : "en");
export const setLang = (l) => put("bharti_lang", l === "as" ? "as" : "en");
export const langBtnLabel = (p) => (getLang(p) === "as" ? "English" : "অসমীয়া");

export function getTrack(p, uid) {
  const t = get("bharti_track_" + uid);
  return t && tracksFor(p).includes(t) ? t : "ssc";
}
export const setTrack = (uid, t) => put("bharti_track_" + uid, t);
export const trackName = (id) => (TRACKS[id] ? TRACKS[id].name : "SSC");
