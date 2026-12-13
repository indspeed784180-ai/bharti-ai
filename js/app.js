import { auth, db } from "./firebase.js";
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, onAuthStateChanged, signOut, updateProfile } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { doc, setDoc, getDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
let mode = "login";

function setMode(next) {
  mode = next;
  $("loginTab").classList.toggle("active", mode === "login");
  $("registerTab").classList.toggle("active", mode === "register");
  $("nameWrap").classList.toggle("hidden", mode === "login");
  $("stateWrap").classList.toggle("hidden", mode === "login");
  $("submitBtn").textContent = mode === "login" ? "Login" : "Create account";
  $("password").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("authMessage").textContent = "";
}
$("loginTab").addEventListener("click", () => setMode("login"));
$("registerTab").addEventListener("click", () => setMode("register"));

$("authForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("submitBtn").disabled = true;
  $("authMessage").textContent = "Please wait…";
  const email = $("email").value.trim();
  const password = $("password").value;
  try {
    if (mode === "register") {
      const name = $("name").value.trim();
      const state = $("state").value;
      if (!name || !state) throw new Error("Please enter your name and select your state.");
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(credential.user, { displayName: name });
      await setDoc(doc(db, "users", credential.user.uid), {
        name, email, state, points: 0, createdAt: serverTimestamp()
      });
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (error) {
    $("authMessage").textContent = error.message || "Something went wrong.";
  } finally {
    $("submitBtn").disabled = false;
  }
});

$("logoutBtn").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  $("authView").classList.toggle("hidden", !!user);
  $("homeView").classList.toggle("hidden", !user);
  $("logoutBtn").classList.toggle("hidden", !user);
  if (!user) return;
  $("userName").textContent = user.displayName || "Student";
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists() && snap.data().name) $("userName").textContent = snap.data().name;
  } catch (error) {
    console.warn("Could not load profile:", error);
  }
});
