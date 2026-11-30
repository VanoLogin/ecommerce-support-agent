/** Product catalog: loading, lookup and text representations. */
import { readFileSync } from "node:fs";
import * as z from "zod";
import type { Product } from "./types.js";

const ProductSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  brand: z.string(),
  price: z.number().nonnegative(),
  currency: z.string(),
  stock: z.number().int().nonnegative(),
  rating: z.number(),
  tags: z.array(z.string()),
  description: z.string(),
  specs: z.record(z.string(), z.union([z.string(), z.number()])),
  bulky: z.boolean(),
  returnPolicy: z.enum(["standard", "unopened_only"]),
});

export interface Catalog {
  all(): Product[];
  /** Case-insensitive lookup by SKU. */
  find(sku: string): Product | undefined;
}

/** Loads and validates the catalog file. */
export function loadCatalog(file: string): Catalog {
  const products: Product[] = z.array(ProductSchema).parse(JSON.parse(readFileSync(file, "utf8")));
  const bySku = new Map(products.map((product) => [product.id.toUpperCase(), product]));
  return {
    all: () => products,
    find: (sku) => bySku.get(sku.trim().toUpperCase()),
  };
}

/** Full product description used for embeddings and detailed answers. */
export function productToText(product: Product): string {
  const specs = Object.entries(product.specs)
    .map(([key, value]) => `${key}: ${value}`)
    .join(", ");
  const stock = product.stock > 0 ? `${product.stock} in stock` : "out of stock";
  return (
    `${product.name} (${product.id}). Category: ${product.category}. Brand: ${product.brand}. ` +
    `Price: ${product.price} ${product.currency}. Availability: ${stock}. Rating: ${product.rating}. ` +
    `Tags: ${product.tags.join(", ")}. ${product.description} Specs: ${specs}.`
  );
}

/** Compact product card returned by search tools. */
export function summarizeProduct(product: Product) {
  return {
    sku: product.id,
    name: product.name,
    price: `${product.price} ${product.currency}`,
    availability: product.stock > 0 ? `${product.stock} in stock` : "out of stock",
    rating: product.rating,
    description: product.description,
  };
}
