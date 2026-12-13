export function formatCategoryLimit(nama: string, batas: number | null): string {
  const kategori = nama.trim().toLowerCase();
  if (batas === null) return kategori === "seragam sekolah" ? "Menyesuaikan" : "Tanpa batas";
  return /^(sandal|sepatu)$/.test(kategori) ? `${batas} pasang` : String(batas);
}

export function formatCategoryLimitError(message: string): string {
  return message.replace(/^(Batas (?:sandal|sepatu) untuk santri ini \d+) buah sudah tercapai\.$/i, "$1 pasang sudah tercapai.");
}
