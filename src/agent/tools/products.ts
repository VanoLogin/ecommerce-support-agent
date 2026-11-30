/** Read-only catalog tools for the product agent. */
import * as z from "zod";
import { tool } from "langchain";
import { settings } from "../../config/settings.js";
import { productToText, summarizeProduct } from "../../domain/catalog.js";
import type { Product } from "../../domain/types.js";
import type { AgentDeps } from "../deps.js";
import { createDeliveryTool } from "./delivery.js";

export function createProductTools(deps: Pick<AgentDeps, "catalog" | "stores">) {
  const { catalog } = deps;

  const searchProducts = tool(
    async ({ query, maxPrice }) => {
      const hits = await deps.stores.products.similaritySearch(query, settings.retrieval.productsK);
      const products = hits.map((hit) => catalog.find(String(hit.metadata.sku))).filter((product): product is Product => Boolean(product));
      const affordable = maxPrice === undefined ? products : products.filter((product) => product.price <= maxPrice);
      if (affordable.length === 0) return "No matching products found. Suggest refining the request or the budget.";
      return affordable.map(summarizeProduct);
    },
    {
      name: "search_products",
      description:
        'Semantic search over the product catalog by description, name or purpose (e.g. "noise cancelling headphones", "laptop for study"). Returns up to 4 products with price and availability.',
      schema: z.object({
        query: z.string().describe("What the customer is looking for, in English"),
        maxPrice: z.number().positive().optional().describe("Maximum price in EUR, if the customer named a budget"),
      }),
    },
  );

  const getProduct = tool(
    async ({ sku }) => {
      const product = catalog.find(sku);
      return product ? productToText(product) : `Product ${sku} not found.`;
    },
    {
      name: "get_product",
      description: "Full product card by SKU (SKU-xxxx): specifications, description, price, availability.",
      schema: z.object({ sku: z.string().describe("Product SKU, e.g. SKU-3001") }),
    },
  );

  const checkStock = tool(
    async ({ sku }) => {
      const product = catalog.find(sku);
      if (!product) return `Product ${sku} not found.`;
      return { sku: product.id, name: product.name, inStock: product.stock > 0, quantity: product.stock };
    },
    {
      name: "check_stock",
      description: "Checks whether a product is in stock, by SKU.",
      schema: z.object({ sku: z.string().describe("Product SKU, e.g. SKU-3001") }),
    },
  );

  const compareProducts = tool(
    async ({ skus }) => {
      const products = skus.map((sku) => catalog.find(sku)).filter((product): product is Product => Boolean(product));
      if (products.length < 2) return "At least two existing SKUs are needed for a comparison.";
      const specNames = [...new Set(products.flatMap((product) => Object.keys(product.specs)))];
      const specs = specNames.map((spec) => ({
        spec,
        ...Object.fromEntries(products.map((product) => [product.id, product.specs[spec] ?? "-"])),
      }));
      return { products: products.map(summarizeProduct), specs };
    },
    {
      name: "compare_products",
      description: "Compares two or three products by price and specifications.",
      schema: z.object({ skus: z.array(z.string()).min(2).max(3).describe("SKUs of the products to compare") }),
    },
  );

  return [searchProducts, getProduct, checkStock, compareProducts, createDeliveryTool(deps)];
}
