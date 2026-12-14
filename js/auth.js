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

const EMAIL_DOMAIN = "bhartiai.app"; // not a real email, only used to build a login ID from the phone number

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
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no look-alike characters
  let c = "BA";
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

export function friendlyError(err) {
  if (err && err.code === "custom") return err.message;
  const code = err && err.code ? err.code : "";
  const map = {
    "auth/email-already-in-use": "This mobile number is already registered. Please log in.",
    "auth/invalid-credential": "Incorrect mobile number or password.",
    "auth/wrong-password": "Incorrect password.",
    "auth/user-not-found": "This mobile number is not registered.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/too-many-requests": "Too many attempts. Please try again later.",
    "auth/network-request-failed": "Network error. Please check your internet connection.",
    "permission-denied": "Permission denied. Please contact support."
  };
  return map[code] || "Something went wrong. Please try again.";
}

export async function signup({ name, phone, password, state, refCode }) {
  phone = cleanPhone(phone);
  name = String(name || "").trim();
  if (name.length < 2) throw { code: "custom", message: "Please enter your name." };
  if (!/^[6-9]\d{9}$/.test(phone)) throw { code: "custom", message: "Enter a valid 10-digit mobile number." };
  if (!state) throw { code: "custom", message: "Please select your state." };

  const cred = await createUserWithEmailAndPassword(auth, phoneToEmail(phone), password);
  const uid = cred.user.uid;

  // Find the friend who referred this user (optional)
  let referredBy = null;
  refCode = String(refCode || "").trim().toUpperCase();
  if (refCode) {
    try {
      const snap = await getDoc(doc(db, "referralCodes", refCode));
      if (snap.exists() && snap.data().uid !== uid) referredBy = snap.data().uid;
    } catch (e) { /* an invalid code should not block signup */ }
  }

  const myCode = makeCode();
  try {
    await setDoc(doc(db, "users", uid), {
      name,
      phone,
      state,
      examTime: "18:00",
      plan: "none",
      points: 0,
      expiresAt: null,
      startAt: null,
      referralCode: myCode,
      referredBy,
      createdAt: serverTimestamp()
    });
    await setDoc(doc(db, "referralCodes", myCode), { uid });
    // Public leaderboard card: first name only, never the phone number
    await setDoc(doc(db, "board", uid), {
      name: name.split(/\s+/)[0],
      state,
      referrerUid: referredBy,
      points: 0,
      daysPassed: 0,
      days: {},
      updatedAt: serverTimestamp()
    });
  } catch (e) {
    // Profile could not be saved: remove the half-created account so signup can be retried
    try { await cred.user.delete(); } catch (_) {}
    throw e;
  }
  return cred.user;
}

export async function login(phone, password) {
  phone = cleanPhone(phone);
  if (!/^[6-9]\d{9}$/.test(phone)) throw { code: "custom", message: "Enter a valid 10-digit mobile number." };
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

// Page guard: sends the visitor to the login page if not signed in
export function requireLogin(callback) {
  onAuthStateChanged(auth, async (user) => {
    if (!user) { location.href = "index.html"; return; }
    const profile = await getProfile(user.uid);
    callback(user, profile);
  });
}

// For display only. The real check is in firestore.rules
export function isPremiumActive(profile) {
  if (!profile || profile.plan !== "active" || !profile.expiresAt) return false;
  return profile.expiresAt.toDate() > new Date();
}

export { onAuthStateChanged };
