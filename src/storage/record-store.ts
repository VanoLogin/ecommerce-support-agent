/** Record persistence for approvals, tickets, returns and order updates. */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export interface StoredRecord {
  id: string;
}

export interface RecordStore {
  list<T extends StoredRecord>(collection: string): Promise<T[]>;
  get<T extends StoredRecord>(collection: string, id: string): Promise<T | undefined>;
  /** Inserts the record or replaces the one with the same id. */
  put<T extends StoredRecord>(collection: string, record: T): Promise<void>;
  /** Atomically replaces a record with the result of `change`. Returns undefined when it does not exist. */
  update<T extends StoredRecord>(collection: string, id: string, change: (current: T) => T): Promise<T | undefined>;
}

function upsert<T extends StoredRecord>(records: T[], record: T): T[] {
  const index = records.findIndex((item) => item.id === record.id);
  if (index === -1) return [...records, record];
  return records.map((item, i) => (i === index ? record : item));
}

/** In-memory store for tests. */
export function createMemoryStore(): RecordStore {
  const data = new Map<string, StoredRecord[]>();
  const read = <T extends StoredRecord>(collection: string) => (data.get(collection) ?? []) as T[];

  return {
    async list<T extends StoredRecord>(collection: string) {
      return [...read<T>(collection)];
    },
    async get<T extends StoredRecord>(collection: string, id: string) {
      return read<T>(collection).find((item) => item.id === id);
    },
    async put(collection, record) {
      data.set(collection, upsert(read(collection), record));
    },
    async update<T extends StoredRecord>(collection: string, id: string, change: (current: T) => T) {
      const current = read<T>(collection).find((item) => item.id === id);
      if (!current) return undefined;
      const next = change(current);
      data.set(collection, upsert(read(collection), next));
      return next;
    },
  };
}

/** One JSON file per collection. Operations on a collection run one at a time. */
export function createFileStore(dir: string): RecordStore {
  const queues = new Map<string, Promise<unknown>>();
  const fileOf = (collection: string) => path.join(dir, `${collection}.json`);

  async function read<T extends StoredRecord>(collection: string): Promise<T[]> {
    try {
      return JSON.parse(await readFile(fileOf(collection), "utf8")) as T[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  async function write(collection: string, records: StoredRecord[]): Promise<void> {
    await mkdir(dir, { recursive: true });
    const temporary = `${fileOf(collection)}.tmp`;
    await writeFile(temporary, JSON.stringify(records, null, 2), "utf8");
    await rename(temporary, fileOf(collection));
  }

  function enqueue<R>(collection: string, task: () => Promise<R>): Promise<R> {
    const run = (queues.get(collection) ?? Promise.resolve()).then(task);
    queues.set(
      collection,
      run.catch(() => undefined),
    );
    return run;
  }

  return {
    list: (collection) => enqueue(collection, () => read(collection)),
    get: <T extends StoredRecord>(collection: string, id: string) =>
      enqueue(collection, async () => (await read<T>(collection)).find((item) => item.id === id)),
    put: (collection, record) => enqueue(collection, async () => write(collection, upsert(await read(collection), record))),
    update: <T extends StoredRecord>(collection: string, id: string, change: (current: T) => T) =>
      enqueue(collection, async () => {
        const records = await read<T>(collection);
        const current = records.find((item) => item.id === id);
        if (!current) return undefined;
        const next = change(current);
        await write(collection, upsert(records, next));
        return next;
      }),
  };
}
