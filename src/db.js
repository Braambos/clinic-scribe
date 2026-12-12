// Local storage on this device only (IndexedDB).
// Every record has an id and updatedAt so it can be synced to a server later.

const DB_NAME = "clinic-scribe";
const DB_VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("sessions")) {
          const s = db.createObjectStore("sessions", { keyPath: "id" });
          s.createIndex("createdAt", "createdAt");
        }
        // Audio chunks waiting to be transcribed. Deleted as soon as they are.
        if (!db.objectStoreNames.contains("audio")) {
          const a = db.createObjectStore("audio", { keyPath: "id" });
          a.createIndex("sessionId", "sessionId");
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => (result = r));
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
  });
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const uid = () => crypto.randomUUID();

export async function saveSession(session) {
  session.updatedAt = new Date().toISOString();
  await tx("sessions", "readwrite", (s) => s.put(session));
  return session;
}

export async function getSession(id) {
  return tx("sessions", "readonly", (s) => reqP(s.get(id)));
}

export async function listSessions() {
  const all = await tx("sessions", "readonly", (s) => reqP(s.getAll()));
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteSession(id) {
  const chunks = await audioForSession(id);
  await tx("audio", "readwrite", (s) => chunks.forEach((c) => s.delete(c.id)));
  await tx("sessions", "readwrite", (s) => s.delete(id));
}

export async function putAudio(chunk) {
  await tx("audio", "readwrite", (s) => s.put(chunk));
}

export async function deleteAudio(id) {
  await tx("audio", "readwrite", (s) => s.delete(id));
}

export async function audioForSession(sessionId) {
  const list = await tx("audio", "readonly", (s) =>
    reqP(s.index("sessionId").getAll(sessionId)),
  );
  return list.sort((a, b) => a.index - b.index);
}

export async function exportAll() {
  return { exportedAt: new Date().toISOString(), sessions: await listSessions() };
}

export async function wipeAll() {
  await tx("audio", "readwrite", (s) => s.clear());
  await tx("sessions", "readwrite", (s) => s.clear());
}
