import { initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  indexedDBLocalPersistence,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

const app = initializeApp(firebaseConfig);
function createDb() {
  if (typeof window === "undefined") {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId,
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}
export const db = createDb();
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

export function safeAvatarUrl(raw: string | null | undefined): string {
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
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

export async function ensureAuthTokenReady(): Promise<void> {
  if (!auth.currentUser) return;
  try {
    await auth.currentUser.getIdToken(false);
  } catch {
    // Let Firestore surface auth errors if token cannot be acquired
  }
}

export async function signInWithGoogle(): Promise<User> {
  if (typeof window === "undefined") {
    throw new Error("Google sign-in is only available in the browser.");
  }
  await ensureAuthPersistence();
  const result = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
  return result.user;
}

export async function signOutFromGoogle(): Promise<void> {
  await signOut(auth);
}
