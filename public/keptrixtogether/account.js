import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, updateProfile, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";

const apiBase = (window.TOGETHER_API_BASE || "").replace(/\/$/, "");
const $ = (id) => document.getElementById(id);
const form = $("authForm");
const message = $("message");
let auth = null;
let mode = "signin";
let currentUser = null;

function say(text, success = false) {
  message.textContent = text;
  message.className = "message" + (success ? " success" : "");
}
function setMode(next) {
  mode = next;
  $("signinTab").classList.toggle("active", mode === "signin");
  $("signupTab").classList.toggle("active", mode === "signup");
  $("nameLabel").classList.toggle("hidden", mode !== "signup");
  $("forgotButton").classList.toggle("hidden", mode !== "signin");
  $("heading").textContent = mode === "signup" ? "Make it Together." : "Welcome back.";
  $("intro").textContent = mode === "signup" ? "Create a secure account for your private circle." : "Sign in to continue to your circle.";
  $("submitButton").innerHTML = mode === "signup" ? "Create account <span>→</span>" : "Sign in <span>→</span>";
  $("password").autocomplete = mode === "signup" ? "new-password" : "current-password";
  say("");
}
async function apiRequest(path, user, body) {
  if (!apiBase) throw new Error("Together API address has not been configured yet.");
  const token = await user.getIdToken(true);
  const response = await fetch(apiBase + path, {
    method: body ? "PATCH" : "GET",
    headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Could not connect to your Together account.");
  return data;
}
async function syncAccount(user) {\n  await apiRequest("/v1/me", user);\n  if (user.displayName && user.displayName.trim()) await apiRequest("/v1/me", user, { displayName: user.displayName.trim() });\n}\nfunction showSignedIn(user) {
  $("authForm").classList.add("hidden");
  $("signinTab").parentElement.classList.add("hidden");
  $("forgotButton").classList.add("hidden");
  $("accountState").classList.remove("hidden");
  $("accountEmail").textContent = user.email || "Signed in";
  $("heading").textContent = "You're home.";
  $("intro").textContent = "Your Together account is ready.";
}
async function boot() {
  if (!apiBase) { say("Account sign-in is being connected. Please try again later."); $("submitButton").disabled = true; return; }
  const configResponse = await fetch(apiBase + "/public-config");
  const config = await configResponse.json();
  if (!configResponse.ok || !config.firebase) throw new Error(config.error || "Sign-in is not configured yet.");
  auth = getAuth(initializeApp(config.firebase));
  onAuthStateChanged(auth, async user => {
    currentUser = user;
    if (!user) return;
    if (!user.emailVerified) {
      showSignedIn(user);
      $("heading").textContent = "Verify your email.";
      $("intro").textContent = "Open the verification link we sent to your inbox, then sign in again.";
      return;
    }
    try {
      await apiRequest("/v1/me", user);
      showSignedIn(user);
    } catch (error) { say(error.message); }
  });
}
$("signinTab").addEventListener("click", () => setMode("signin"));
$("signupTab").addEventListener("click", () => setMode("signup"));
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!auth) return say("Sign-in is not configured yet.");
  const email = $("email").value.trim();
  const password = $("password").value;
  const button = $("submitButton");
  button.disabled = true;
  try {
    if (mode === "signup") {
      const displayName = $("displayName").value.trim();
      if (!displayName) throw new Error("Please enter your name.");
      if (password.length < 8) throw new Error("Use a password with at least 8 characters.");
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(credential.user, { displayName });
      await sendEmailVerification(credential.user);
      await signOut(auth);
      setMode("signin");
      say("Account created. Check your email and verify your address, then return here to sign in.", true);
    } else {
      const credential = await signInWithEmailAndPassword(auth, email, password);
      if (!credential.user.emailVerified) {
        await sendEmailVerification(credential.user);
        await signOut(auth);
        throw new Error("Please verify your email using the link we just sent.");
      }
      await apiRequest("/v1/me", credential.user);
      showSignedIn(credential.user);
      say("You're signed in.", true);
    }
  } catch (error) {
    const errors = {
      "auth/email-already-in-use": "An account already exists for this email. Try signing in.",
      "auth/invalid-email": "Enter a valid email address.",
      "auth/weak-password": "Choose a stronger password with at least 8 characters.",
      "auth/invalid-credential": "Email or password is incorrect."
    };
    say(errors[error.code] || error.message);
  } finally { button.disabled = false; }
});
$("forgotButton").addEventListener("click", async () => {
  if (!auth) return say("Sign-in is not configured yet.");
  const email = $("email").value.trim();
  if (!email) return say("Enter your email address first.");
  try { await sendPasswordResetEmail(auth, email); say("If an account exists for that address, a password reset email has been sent.", true); }
  catch (error) { say(error.message); }
});
$("continueButton").addEventListener("click", async () => {
  if (!currentUser || !currentUser.emailVerified) return say("Verify your email before continuing.");
  try {
    await syncAccount(currentUser);
    window.location.href = "./";
  } catch (error) { say(error.message); }
});
$("signoutButton").addEventListener("click", async () => { if (auth) await signOut(auth); $("accountState").classList.add("hidden"); $("authForm").classList.remove("hidden"); $("signinTab").parentElement.classList.remove("hidden"); setMode("signin"); });
boot().catch(error => say(error.message));