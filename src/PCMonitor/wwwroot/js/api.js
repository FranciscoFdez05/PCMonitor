let csrfToken = null;

export class ApiError extends Error {
  constructor(status, code) {
    super(`HTTP ${status}`);
    this.status = status;
    this.code = code;
  }
}

async function send(path, options = {}) {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...options });
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw new ApiError(response.status, details?.error);
  }
  return response;
}

function post(path) {
  return send(path, { method: "POST", headers: { "X-CSRF-Token": csrfToken ?? "" } });
}

export async function openSession() {
  const response = await send("/api/session", { signal: AbortSignal.timeout(8000) });
  ({ csrfToken } = await response.json());
}

export async function logIn(token) {
  const response = await send("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token })
  });
  ({ csrfToken } = await response.json());
}

export async function loadConnection() {
  return (await send("/api/connection")).json();
}

export async function loadSettings() {
  return (await send("/api/settings")).json();
}

async function saveSettings(path, values) {
  const response = await send(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken ?? "" },
    body: JSON.stringify(values)
  });
  return response.json();
}

export const saveNetworks = (networks) => saveSettings("/api/settings/networks", { networks });
export const saveConnection = (connection) => saveSettings("/api/settings/connection", connection);

export const logOut = () => post("/api/logout");
export const requestSleep = () => post("/api/power/sleep");
export const requestShutdown = () => post("/api/power/shutdown");
export const requestSignOut = () => post("/api/power/signout");
