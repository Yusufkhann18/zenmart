export function getWishlistProducts(catalog, savedIds) {
  const saved = new Set(savedIds);
  return catalog.filter((product) => saved.has(product.id));
}
