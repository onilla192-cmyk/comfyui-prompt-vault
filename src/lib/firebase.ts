import { initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  indexedDBLocalPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import firebaseConfig from "../../firebase-applet-config.json";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

export const DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"] as const;

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });
for (const scope of DRIVE_SCOPES) {
  googleProvider.addScope(scope);
}

// In-memory only OAuth access token cache for Google Drive API calls.
// Never stored in localStorage or sessionStorage.
let cachedDriveAccessToken: string | null = null;

if (typeof window !== "undefined") {
  onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedDriveAccessToken = null;
    }
  });
}

export function getCachedDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearCachedDriveAccessToken(): void {
  cachedDriveAccessToken = null;
}

export function getAuthErrorCode(reason: unknown): string {
  if (reason && typeof reason === "object" && "code" in reason) {
    return String((reason as { code?: unknown }).code || "");
  }
  return "";
}

export function friendlyAuthError(reason: unknown): string {
  const code = getAuthErrorCode(reason);
  const host = typeof window !== "undefined" ? window.location.hostname : "";
  switch (code) {
    case "auth/popup-blocked":
      return "Popup was blocked by your browser. Allow popups for this site and try again (auth/popup-blocked).";
    case "auth/unauthorized-domain":
      return `Domain "${host || "this site"}" isn't authorized in Firebase Auth (auth/unauthorized-domain).`;
    case "auth/operation-not-allowed":
      return "Google sign-in isn't enabled for this Firebase project (auth/operation-not-allowed).";
    case "auth/operation-not-supported-in-this-environment":
      return "Popup sign-in isn't supported inside this view. Open the app in its own tab and try again (auth/operation-not-supported-in-this-environment).";
    case "auth/web-storage-unsupported":
      return "Browser storage/cookies are blocked. Allow cookies or open the app in a regular tab (auth/web-storage-unsupported).";
    case "auth/network-request-failed":
      return "Network error reaching Google sign-in. Check your connection or ad blocker (auth/network-request-failed).";
    case "auth/internal-error":
      return "Google sign-in hit an internal error. Try allowing popups/cookies or opening the app in a new tab (auth/internal-error).";
    case "auth/invalid-api-key":
    case "auth/app-not-authorized":
      return `Firebase app configuration error (${code}).`;
    default: {
      if (code) return `Could not sign in with Google (${code}).`;
      const msg = reason instanceof Error ? reason.message : "";
      return msg ? `Could not sign in with Google: ${msg.slice(0, 120)}` : "Could not sign in with Google. Please try again.";
    }
  }
}

async function ensureAuthPersistence(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await setPersistence(auth, indexedDBLocalPersistence);
  } catch {
    try {
      await setPersistence(auth, browserLocalPersistence);
    } catch {
      // Keep default SDK persistence if storage APIs are restricted
    }
  }
}

export async function connectGoogleDriveToken(): Promise<{ user: User; accessToken: string }> {
  if (typeof window === "undefined") {
    throw new Error("Google Drive connection is only available in the browser.");
  }
  await ensureAuthPersistence();
  const result = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error("Could not get Google Drive permission. Please try again.");
  }
  cachedDriveAccessToken = credential.accessToken;
  return { user: result.user, accessToken: credential.accessToken };
}

export async function signOutFromGoogle(): Promise<void> {
  cachedDriveAccessToken = null;
  await signOut(auth);
}
