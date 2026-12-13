import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

// Firebase web configuration for BHARTI AI project.
const firebaseConfig = {
  apiKey: "AIzaSyAMyzNyPL7sDzgvUprGGOFxSC4ppcShfg",
  authDomain: "bharti-ai-india.firebaseapp.com",
  projectId: "bharti-ai-india",
  storageBucket: "bharti-ai-india.firebasestorage.app",
  messagingSenderId: "185062689341",
  appId: "1:185062689341:web:d8b86947a86fac0953b854"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
