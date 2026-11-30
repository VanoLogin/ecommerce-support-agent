/** Builds the documents that go into the vector store: product cards and knowledge-base sections. */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Document } from "@langchain/core/documents";
import { productToText, type Catalog } from "../domain/catalog.js";

/** One document per product. */
export function buildProductDocuments(catalog: Catalog): Document[] {
  return catalog.all().map(
    (product) =>
      new Document({
        pageContent: productToText(product),
        metadata: { source: "products.json", sku: product.id, category: product.category, price: product.price },
      }),
  );
}

/** Splits a Markdown file into one document per `##` section. */
export function splitMarkdownSections(markdown: string, source: string): Document[] {
  return markdown
    .split(/\n(?=## )/)
    .map((block) => block.trim())
    .filter((block) => block.startsWith("## "))
    .map((block) => {
      const title =
        block
          .split("\n")[0]
          ?.replace(/^#+\s*/, "")
          .trim() ?? source;
      return new Document({ pageContent: block, metadata: { source, title } });
    });
}

/** Reads every Markdown file in the knowledge directory. */
export async function buildPolicyDocuments(dir: string): Promise<Document[]> {
  const files = (await readdir(dir)).filter((file) => file.endsWith(".md")).sort();
  const sections = await Promise.all(files.map(async (file) => splitMarkdownSections(await readFile(path.join(dir, file), "utf8"), file)));
  return sections.flat();
}
