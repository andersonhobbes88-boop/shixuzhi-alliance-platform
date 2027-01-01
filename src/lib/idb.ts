"use client";

/**
 * 黑市计算截图 IndexedDB 持久化。
 * localStorage 容量有限（约 5MB）装不下多张大图，截图 dataUri 存 IndexedDB；
 * 计算结果（小 JSON）仍存 localStorage。
 */

const DB_NAME = "coze-market";
const DB_VERSION = 1;
const STORE = "images";

export interface MarketStoredImage {
  id: string;
  dataUri: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB 打开失败"));
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB 操作失败"));
    });
  } finally {
    db.close();
  }
}

export async function idbPutImages(entries: MarketStoredImage[]): Promise<void> {
  if (entries.length === 0) return;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      for (const e of entries) store.put(e);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB 写入失败"));
    });
  } finally {
    db.close();
  }
}

export async function idbDeleteImage(id: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(id));
}

export async function idbClearImages(): Promise<void> {
  await withStore("readwrite", (store) => store.clear());
}

export async function idbAllImages(): Promise<MarketStoredImage[]> {
  try {
    const rows = await withStore<MarketStoredImage[]>("readonly", (store) => store.getAll() as IDBRequest<MarketStoredImage[]>);
    return rows ?? [];
  } catch {
    return [];
  }
}

export async function clearMarketSession(){
  try{for(const k of ["market_cart_v1","market_items_v1","market_summary_v1","market_owner"])localStorage.removeItem(k)}catch{}
  await idbClearImages().catch(()=>{})
}
