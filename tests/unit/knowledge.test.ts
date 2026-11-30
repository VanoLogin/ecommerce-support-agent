import { describe, expect, it } from "vitest";
import { citationsUsed, formatContext } from "../../src/agent/nodes/policy.js";
import { settings } from "../../src/config/settings.js";
import { loadCatalog } from "../../src/domain/catalog.js";
import { buildPolicyDocuments, buildProductDocuments, splitMarkdownSections } from "../../src/knowledge/documents.js";

describe("knowledge documents", () => {
  it("splits Markdown into one document per section", () => {
    const docs = splitMarkdownSections("# Title\n\nintro\n\n## First\nalpha\n\n## Second\nbeta", "sample.md");
    expect(docs.map((doc) => doc.metadata)).toEqual([
      { source: "sample.md", title: "First" },
      { source: "sample.md", title: "Second" },
    ]);
    expect(docs[0]?.pageContent).toBe("## First\nalpha");
  });

  it("loads every policy file with its section titles", async () => {
    const docs = await buildPolicyDocuments(settings.paths.knowledge);
    const sources = new Set(docs.map((doc) => doc.metadata.source));
    expect(sources).toEqual(new Set(["faq.md", "warranty.md"]));
    expect(docs.map((doc) => doc.metadata.title)).toEqual(
      expect.arrayContaining(["Delivery", "Returns and exchanges", "Order cancellation", "Batteries"]),
    );
  });

  it("creates one document per product", () => {
    const catalog = loadCatalog(settings.paths.products);
    const docs = buildProductDocuments(catalog);
    expect(docs).toHaveLength(catalog.all().length);
    expect(docs[0]?.metadata).toMatchObject({ source: "products.json", sku: "SKU-1001" });
  });
});

describe("citations", () => {
  const hits = [
    { source: "faq.md", title: "Delivery", text: "A" },
    { source: "warranty.md", title: "Batteries", text: "B" },
  ];

  it("numbers the retrieved sections", () => {
    const { context, citations } = formatContext(hits);
    expect(context).toBe("[1] (faq.md > Delivery)\nA\n\n[2] (warranty.md > Batteries)\nB");
    expect(citations).toEqual([
      { n: 1, source: "faq.md", title: "Delivery" },
      { n: 2, source: "warranty.md", title: "Batteries" },
    ]);
  });

  it("keeps only the sources the answer refers to", () => {
    const { citations } = formatContext(hits);
    expect(citationsUsed("80% capacity for 12 months [2].", citations)).toEqual([{ n: 2, source: "warranty.md", title: "Batteries" }]);
    expect(citationsUsed("I do not know.", citations)).toEqual([]);
    expect(citationsUsed("See [7].", citations)).toEqual([]);
  });
});
