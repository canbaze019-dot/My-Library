// Google Drive-backed storage: each user's book list lives as a JSON file
// in a visible "My Library App" folder in their own Drive. No backend server.

const GOOGLE_CLIENT_ID = "1099240970978-ik561mojkjkrp9vblmbmo8m5vor7o45f.apps.googleusercontent.com";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const APP_FOLDER_NAME = "My Library App";
const LIBRARY_FILE_NAME = "library.json";
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const TOKEN_STORAGE_KEY = "mylibrary_gdrive_token";

let tokenClient = null;
let accessToken = null;
let tokenExpiresAt = 0;
let cachedFolderId = null;
let cachedFileId = null;

function loadStoredToken() {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return false;
    const { token, expiresAt } = JSON.parse(raw);
    if (!token || Date.now() >= expiresAt) return false;
    accessToken = token;
    tokenExpiresAt = expiresAt;
    return true;
  } catch (err) {
    return false;
  }
}

function storeToken(token, expiresInSeconds) {
  accessToken = token;
  tokenExpiresAt = Date.now() + expiresInSeconds * 1000 - 60000; // refresh a minute early
  localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify({ token, expiresAt: tokenExpiresAt }));
}

function clearToken() {
  accessToken = null;
  tokenExpiresAt = 0;
  cachedFolderId = null;
  cachedFileId = null;
  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

function isSignedIn() {
  return !!accessToken && Date.now() < tokenExpiresAt;
}

function initGoogleAuth() {
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID,
    scope: DRIVE_SCOPE,
    callback: () => {}, // set per-call in signIn()
  });
}

function signIn() {
  return new Promise((resolve, reject) => {
    tokenClient.callback = (resp) => {
      if (resp.error) {
        reject(new Error(resp.error));
        return;
      }
      storeToken(resp.access_token, resp.expires_in);
      resolve();
    };
    tokenClient.requestAccessToken({ prompt: "" });
  });
}

function signOut() {
  if (accessToken) {
    google.accounts.oauth2.revoke(accessToken, () => {});
  }
  clearToken();
}

async function driveFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { ...(options.headers || {}), Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    clearToken();
    throw new Error("drive_auth_expired");
  }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.clone().json();
      detail = (body.error && body.error.message) || detail;
    } catch (err) {
      /* response wasn't JSON */
    }
    throw new Error(`Drive API error (${res.status}): ${detail}`);
  }
  return res;
}

async function findOrCreateFolder() {
  const q = encodeURIComponent(
    `name='${APP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const res = await driveFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name)`);
  const data = await res.json();
  if (data.files && data.files.length) return data.files[0].id;

  const createRes = await driveFetch(`${DRIVE_API}/files`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: APP_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }),
  });
  const folder = await createRes.json();
  return folder.id;
}

async function findLibraryFile(folderId) {
  const q = encodeURIComponent(`name='${LIBRARY_FILE_NAME}' and '${folderId}' in parents and trashed=false`);
  const res = await driveFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name)`);
  const data = await res.json();
  return data.files && data.files.length ? data.files[0].id : null;
}

async function ensureLibraryFile() {
  if (!cachedFolderId) cachedFolderId = await findOrCreateFolder();
  if (!cachedFileId) cachedFileId = await findLibraryFile(cachedFolderId);
  return cachedFileId;
}

async function loadLibrary() {
  const fileId = await ensureLibraryFile();
  if (!fileId) return [];
  const res = await driveFetch(`${DRIVE_API}/files/${fileId}?alt=media`);
  if (!res.ok) return [];
  try {
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    return [];
  }
}

async function saveLibrary(books) {
  const content = JSON.stringify(books, null, 2);
  const fileId = await ensureLibraryFile();

  if (!fileId) {
    const metadata = { name: LIBRARY_FILE_NAME, parents: [cachedFolderId], mimeType: "application/json" };
    const form = new FormData();
    form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
    form.append("file", new Blob([content], { type: "application/json" }));
    const res = await driveFetch(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`, {
      method: "POST",
      body: form,
    });
    const data = await res.json();
    cachedFileId = data.id;
  } else {
    await driveFetch(`${DRIVE_UPLOAD_API}/files/${fileId}?uploadType=media`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: content,
    });
  }
}
