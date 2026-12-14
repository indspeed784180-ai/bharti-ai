import { auth, db } from "./firebase-config.js";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc, getDoc, setDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const EMAIL_DOMAIN = "bhartiai.app"; // asli email nahi, sirf login ID banane ke liye

export const STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa",
  "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland",
  "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
  "Uttar Pradesh", "Uttarakhand", "West Bengal", "Delhi", "Jammu and Kashmir",
  "Ladakh", "Chandigarh", "Puducherry"
];

const phoneToEmail = (phone) => `${phone}@${EMAIL_DOMAIN}`;
const cleanPhone = (p) => String(p || "").replace(/\D/g, "");

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // confusing letters hata diye
  let c = "BA";
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

export function friendlyError(err) {
  const code = err && err.code ? err.code : "";
  const map = {
    "auth/email-already-in-use": "Ye number pehle se registered hai. Login karo.",
    "auth/invalid-credential": "Number ya password galat hai.",
    "auth/wrong-password": "Password galat hai.",
    "auth/user-not-found": "Ye number registered nahi hai.",
    "auth/weak-password": "Password kam se kam 6 character ka rakho.",
    "auth/too-many-requests": "Bahut try ho gaye. Thodi der baad try karo.",
    "auth/network-request-failed": "Internet check karo.",
    "permission-denied": "Permission nahi mili. Admin se contact karo."
  };
  return map[code] || "Kuch gadbad hui. Dobara try karo.";
}

export async function signup({ name, phone, password, state, refCode }) {
  phone = cleanPhone(phone);
  name = String(name || "").trim();
  if (name.length < 2) throw { code: "custom", message: "Naam likho." };
  if (!/^[6-9]\d{9}$/.test(phone)) throw { code: "custom", message: "10 digit ka sahi mobile number daalo." };
  if (!state) throw { code: "custom", message: "Apna state chuno." };

  const cred = await createUserWithEmailAndPassword(auth, phoneToEmail(phone), password);
  const uid = cred.user.uid;

  // Referral code se dost ki uid dhundo (agar diya ho)
  let referredBy = null;
  refCode = String(refCode || "").trim().toUpperCase();
  if (refCode) {
    try {
      const snap = await getDoc(doc(db, "referralCodes", refCode));
      if (snap.exists() && snap.data().uid !== uid) referredBy = snap.data().uid;
    } catch (e) { /* galat code ho to ignore, signup na rokein */ }
  }

  const myCode = makeCode();
  try {
    await setDoc(doc(db, "users", uid), {
      name,
      phone,
      state,
      plan: "none",        // admin 'active' karega
      points: 0,
      expiresAt: null,     // admin 30 din ke liye set karega
      startAt: null,
      referralCode: myCode,
      referredBy,
      createdAt: serverTimestamp()
    });
    await setDoc(doc(db, "referralCodes", myCode), { uid });
  } catch (e) {
    // Profile save nahi hua: adhoora account hata do taaki dobara signup ho sake
    try { await cred.user.delete(); } catch (_) {}
    throw e;
  }
  return cred.user;
}

export async function login(phone, password) {
  phone = cleanPhone(phone);
  if (!/^[6-9]\d{9}$/.test(phone)) throw { code: "custom", message: "10 digit ka sahi mobile number daalo." };
  const cred = await signInWithEmailAndPassword(auth, phoneToEmail(phone), password);
  return cred.user;
}

export function logout() {
  return signOut(auth);
}

export async function getProfile(uid) {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? snap.data() : null;
}

// Page guard: login nahi hai to index.html par bhejo
export function requireLogin(callback) {
  onAuthStateChanged(auth, async (user) => {
    if (!user) { location.href = "index.html"; return; }
    const profile = await getProfile(user.uid);
    callback(user, profile);
  });
}

// Subscription abhi chal rahi hai ya nahi (UI ke liye; asli check rules me hai)
export function isPremiumActive(profile) {
  if (!profile || profile.plan !== "active" || !profile.expiresAt) return false;
  return profile.expiresAt.toDate() > new Date();
}

export { onAuthStateChanged };
