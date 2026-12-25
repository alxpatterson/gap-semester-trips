/**
 * The copies of tickets kept on this device, so they open with no signal. IndexedDB rather than the
 * localStorage the rest of the offline copy uses, which holds only about 5 MB of text in all.
 */

/** `pages` are a PDF drawn as pictures (see ticketFiles.ts); absent until that has been done, empty if it can't be. */
export type TicketCopy = { id: string; plan_id: string; data: ArrayBuffer; pages?: ArrayBuffer[]; pageCount?: number };
/** What's kept, without the files: `ready` once there is nothing left to do for it. */
export type TicketInfo = { id: string; plan_id: string; ready: boolean };

const FILES = "files";
const INFO = "info";
let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("gst-tickets", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(FILES, { keyPath: "id" });
      req.result.createObjectStore(INFO, { keyPath: "id" });
    };
    req.onsuccess = () => {
      // iOS can close it while the app is in the background; the next use opens it again.
      req.result.onclose = () => (opening = null);
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    opening = null;
    throw e;
  });
  return opening;
}

async function inStore<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  const attempt = async () => {
    const db = await open();
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction([FILES, INFO], mode);
      const req = work(tx);
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  };
  try {
    return await attempt();
  } catch (e) {
    // A connection the phone closed without saying so fails here, and only once.
    if ((e as DOMException | null)?.name !== "InvalidStateError") throw e;
    opening = null;
    return attempt();
  }
}

export const keepTicket = (t: TicketCopy, ready: boolean) =>
  inStore("readwrite", (tx) => {
    tx.objectStore(FILES).put(t);
    tx.objectStore(INFO).put({ id: t.id, plan_id: t.plan_id, ready } satisfies TicketInfo);
  });

export const readTicket = (id: string) => inStore<TicketCopy | undefined>("readonly", (tx) => tx.objectStore(FILES).get(id));

export const keptTickets = async (): Promise<TicketInfo[]> => (await inStore<TicketInfo[]>("readonly", (tx) => tx.objectStore(INFO).getAll())) ?? [];

export const dropTickets = (ids: string[]) =>
  inStore("readwrite", (tx) => {
    for (const id of ids) {
      tx.objectStore(FILES).delete(id);
      tx.objectStore(INFO).delete(id);
    }
  });

/** On signing out, so the next person to use this device doesn't have them. */
export const forgetTickets = () =>
  inStore("readwrite", (tx) => {
    tx.objectStore(FILES).clear();
    tx.objectStore(INFO).clear();
  }).catch(() => {});
