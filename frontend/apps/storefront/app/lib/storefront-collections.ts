export interface StorefrontCollectionInput {
  id: string;
  name: string;
  slug?: string;
  description?: string;
  productIds?: string[];
  productCount?: number;
  featured?: boolean;
  enabled?: boolean;
  sortOrder?: number;
}

export interface ResolvedStorefrontCollection<T> {
  id: string;
  name: string;
  slug: string;
  description?: string;
  items: T[];
}

export function resolveCollectionsWithProducts<
  T extends {
    id: string;
    name: string;
    category?: string | null;
    sub_category?: string | null;
    brand?: string | null;
    details?: unknown;
  },
>(
  rawCollections: StorefrontCollectionInput[] | undefined | null,
  products: T[],
  options?: { showCollections?: boolean; hasEnabledCollectionsBlock?: boolean },
): ResolvedStorefrontCollection<T>[] {
  if (!Array.isArray(rawCollections) || rawCollections.length === 0) return [];
  // Strictly hide if showCollections is explicitly false AND no enabled collections block overrides it
  if (options?.showCollections === false && !options?.hasEnabledCollectionsBlock) {
    return [];
  }

  const byId = new Map(products.map((p) => [p.id, p]));

  return [...rawCollections]
    .filter((col) => col && col.enabled !== false && Boolean(col.name?.trim()))
    .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999))
    .map((col) => {
      let matched: T[] = [];
      if (Array.isArray(col.productIds) && col.productIds.length > 0) {
        matched = col.productIds
          .map((pid) => byId.get(pid))
          .filter((item): item is T => Boolean(item));
      }

      if (matched.length === 0) {
        const nameNeedle = col.name.trim().toLowerCase();
        const slugNeedle = (col.slug || "").trim().toLowerCase();
        matched = products.filter((p) => {
          const cat = (p.category || "").toLowerCase();
          const sub = (p.sub_category || "").toLowerCase();
          const brand = (p.brand || "").toLowerCase();
          if (cat === nameNeedle || sub === nameNeedle || brand === nameNeedle) return true;
          if (slugNeedle && (cat.includes(slugNeedle) || sub.includes(slugNeedle))) return true;
          return false;
        });
      }

      return {
        id: col.id,
        name: col.name.trim(),
        slug: col.slug || col.id,
        description: col.description?.trim() || undefined,
        items: matched,
      };
    })
    .filter((c) => c.items.length > 0);
}
