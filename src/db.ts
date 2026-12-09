import type { Asset, Project } from "./types.ts";

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("zizo-studio", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("projects", { keyPath: "id" });
      db.createObjectStore("assets", { keyPath: "id" }).createIndex("projectId", "projectId");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function run<T>(store: "projects" | "assets", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const listProjects = () => run<Project[]>("projects", "readonly", (s) => s.getAll());
export const getProject = (id: string) => run<Project | undefined>("projects", "readonly", (s) => s.get(id));
export const putProject = (p: Project) => run("projects", "readwrite", (s) => s.put(p));
export const listAssets = (projectId: string) => run<Asset[]>("assets", "readonly", (s) => s.index("projectId").getAll(projectId));
export const putAsset = (a: Asset) => run("assets", "readwrite", (s) => s.put(a));
export const deleteAsset = (id: string) => run("assets", "readwrite", (s) => s.delete(id));

export async function deleteProject(id: string) {
  for (const a of await listAssets(id)) await deleteAsset(a.id);
  await run("projects", "readwrite", (s) => s.delete(id));
}

export async function duplicateProject(id: string): Promise<Project | null> {
  const src = await getProject(id);
  if (!src) return null;
  const copy: Project = structuredClone(src);
  copy.id = crypto.randomUUID();
  copy.name = `${src.name} (نسخة)`;
  copy.status = "draft";
  copy.createdAt = copy.updatedAt = Date.now();
  const map = new Map<string, string>();
  for (const a of await listAssets(id)) {
    const nid = crypto.randomUUID();
    map.set(a.id, nid);
    await putAsset({ ...a, id: nid, projectId: copy.id });
  }
  copy.scenes.forEach((s) => (s.assetId = s.assetId ? (map.get(s.assetId) ?? null) : null));
  copy.audio = copy.audio.filter((t) => map.has(t.assetId)).map((t) => ({ ...t, assetId: map.get(t.assetId)! }));
  await putProject(copy);
  return copy;
}
