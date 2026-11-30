/**
 * Offline embeddings for tests: character trigram counts hashed into a fixed-size vector.
 * Not semantic, but deterministic, instant and good enough to exercise vector search.
 */
import { Embeddings, type EmbeddingsParams } from "@langchain/core/embeddings";

export class HashEmbeddings extends Embeddings {
  constructor(
    private readonly dims = 256,
    params: EmbeddingsParams = {},
  ) {
    super(params);
  }

  /** Turns a text into a unit-length vector. */
  embed(text: string): number[] {
    const vector = new Array<number>(this.dims).fill(0);
    const normalized = ` ${text.toLowerCase().replace(/\s+/g, " ")} `;
    for (let i = 0; i < normalized.length - 2; i++) {
      let hash = 2166136261;
      for (const char of normalized.slice(i, i + 3)) {
        hash ^= char.charCodeAt(0);
        hash = Math.imul(hash, 16777619) >>> 0;
      }
      const index = hash % this.dims;
      vector[index] = (vector[index] ?? 0) + 1;
    }
    const norm = Math.hypot(...vector) || 1;
    return vector.map((value) => value / norm);
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embed(text));
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.embed(text);
  }
}
