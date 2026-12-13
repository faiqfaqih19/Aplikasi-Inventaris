export function countActiveClothing(items: ReadonlyArray<{ kategori_id: string; status: string }>) {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.status === "aktif") counts.set(item.kategori_id, (counts.get(item.kategori_id) ?? 0) + 1);
  }
  return counts;
}

export function creationCategories<T extends { id: string; aktif: boolean; batas_jumlah?: number | null }>(
  categories: readonly T[], counts: ReadonlyMap<string, number> | null,
) {
  return categories.filter(c => c.aktif && (c.batas_jumlah == null || (counts !== null && (counts.get(c.id) ?? 0) < c.batas_jumlah)));
}
