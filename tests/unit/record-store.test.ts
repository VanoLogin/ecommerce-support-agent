import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createFileStore, createMemoryStore, type RecordStore } from "../../src/storage/record-store.js";

interface Note {
  id: string;
  text: string;
}

const directories: string[] = [];

async function fileStore(): Promise<{ store: RecordStore; dir: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), "record-store-"));
  directories.push(dir);
  return { store: createFileStore(dir), dir };
}

afterAll(async () => {
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe.each([
  ["memory store", async () => createMemoryStore()],
  ["file store", async () => (await fileStore()).store],
])("%s", (_name, create) => {
  it("inserts, replaces and reads records", async () => {
    const store = await create();
    await store.put<Note>("notes", { id: "a", text: "one" });
    await store.put<Note>("notes", { id: "b", text: "two" });
    await store.put<Note>("notes", { id: "a", text: "changed" });
    expect(await store.list<Note>("notes")).toEqual([
      { id: "a", text: "changed" },
      { id: "b", text: "two" },
    ]);
    expect(await store.get<Note>("notes", "b")).toEqual({ id: "b", text: "two" });
    expect(await store.get<Note>("notes", "missing")).toBeUndefined();
    expect(await store.list("empty")).toEqual([]);
  });

  it("updates a record in one step", async () => {
    const store = await create();
    await store.put<Note>("notes", { id: "a", text: "one" });
    expect(await store.update<Note>("notes", "a", (note) => ({ ...note, text: `${note.text}!` }))).toEqual({ id: "a", text: "one!" });
    expect(await store.update<Note>("notes", "missing", (note) => note)).toBeUndefined();
  });

  it("keeps the stored record when the change throws", async () => {
    const store = await create();
    await store.put<Note>("notes", { id: "a", text: "one" });
    await expect(
      store.update<Note>("notes", "a", () => {
        throw new Error("refused");
      }),
    ).rejects.toThrow("refused");
    expect(await store.get<Note>("notes", "a")).toEqual({ id: "a", text: "one" });
    // The store keeps working after a failed operation.
    await store.put<Note>("notes", { id: "b", text: "two" });
    expect(await store.list("notes")).toHaveLength(2);
  });
});

describe("file store", () => {
  it("does not lose records written at the same time", async () => {
    const { store, dir } = await fileStore();
    await Promise.all(Array.from({ length: 25 }, (_, i) => store.put<Note>("notes", { id: `n${i}`, text: String(i) })));
    expect(await store.list("notes")).toHaveLength(25);
    expect(JSON.parse(await readFile(path.join(dir, "notes.json"), "utf8"))).toHaveLength(25);
  });
});
