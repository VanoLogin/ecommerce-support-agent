/**
 * Vector collections for semantic search.
 * Backend: Qdrant when configured, otherwise an in-memory store whose vectors are cached on disk.
 * A collection is re-indexed only when its documents or the embedding model change.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { MemoryVectorStore } from "@langchain/classic/vectorstores/memory";
import type { Document } from "@langchain/core/documents";
import type { EmbeddingsInterface } from "@langchain/core/embeddings";
import type { VectorStoreInterface } from "@langchain/core/vectorstores";
import { QdrantVectorStore } from "@langchain/qdrant";
import { QdrantClient } from "@qdrant/js-client-rest";

export type VectorBackend = "memory" | "qdrant";

export interface CollectionOptions {
  name: string;
  documents: Document[];
  embeddings: EmbeddingsInterface;
  /** Identifies the embedding model; part of the fingerprint. */
  embeddingId: string;
  cacheDir: string;
  qdrant?: { url: string; collectionName: string };
  /** Re-index even when nothing changed. */
  force?: boolean;
}

export interface OpenedCollection {
  store: VectorStoreInterface;
  backend: VectorBackend;
  /** True when documents were embedded during this call. */
  indexed: boolean;
}

interface MemoryCache {
  fingerprint: string;
  vectors: MemoryVectorStore["memoryVectors"];
}

function fingerprintOf(options: CollectionOptions): string {
  const content = options.documents.map((doc) => [doc.pageContent, doc.metadata]);
  return createHash("sha256")
    .update(JSON.stringify([options.embeddingId, content]))
    .digest("hex");
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value), "utf8");
}

async function openMemory(options: CollectionOptions, fingerprint: string): Promise<OpenedCollection> {
  const cacheFile = path.join(options.cacheDir, `${options.name}.json`);
  const cache = options.force ? undefined : await readJson<MemoryCache>(cacheFile);

  if (cache?.fingerprint === fingerprint) {
    const store = new MemoryVectorStore(options.embeddings);
    store.memoryVectors = cache.vectors;
    return { store, backend: "memory", indexed: false };
  }

  const store = await MemoryVectorStore.fromDocuments(options.documents, options.embeddings);
  await writeJson(cacheFile, { fingerprint, vectors: store.memoryVectors } satisfies MemoryCache);
  return { store, backend: "memory", indexed: true };
}

async function openQdrant(
  options: CollectionOptions,
  fingerprint: string,
  target: { url: string; collectionName: string },
): Promise<OpenedCollection> {
  const stateFile = path.join(options.cacheDir, `${options.name}.qdrant.json`);
  const client = new QdrantClient({ url: target.url });

  const exists = (await client.collectionExists(target.collectionName)).exists;
  const count = exists ? (await client.count(target.collectionName)).count : 0;
  const state = await readJson<{ fingerprint: string }>(stateFile);
  const upToDate = !options.force && exists && count === options.documents.length && state?.fingerprint === fingerprint;

  if (upToDate) {
    const store = await QdrantVectorStore.fromExistingCollection(options.embeddings, target);
    return { store, backend: "qdrant", indexed: false };
  }

  if (exists) await client.deleteCollection(target.collectionName);
  const store = await QdrantVectorStore.fromDocuments(options.documents, options.embeddings, target);
  await writeJson(stateFile, { fingerprint });
  return { store, backend: "qdrant", indexed: true };
}

/** Opens a collection for search, indexing it first when needed. */
export async function openCollection(options: CollectionOptions): Promise<OpenedCollection> {
  const fingerprint = fingerprintOf(options);
  return options.qdrant ? openQdrant(options, fingerprint, options.qdrant) : openMemory(options, fingerprint);
}
