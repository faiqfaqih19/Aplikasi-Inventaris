// Letak name tag per kategori (ketentuan pondok). Kunci: nama kategori huruf kecil.
const rules: Record<string, string[]> = {
  gamis: ["Kerah belakang bagian dalam"],
  kaos: ["Kerah belakang bagian dalam"],
  jilbab: ["Segiempat: pojok salah satu sisi", "Instan: lipit tengah depan"],
  "baju dan topi renang": ["Baju: kerah belakang bagian dalam", "Topi: di tengkuk"],
  "seragam sekolah": ["Jilbab: pojok salah satu sisi", "Atasan/Gamis: dada luar sebelah kiri", "Rok: ban pinggang luar"],
  "set sprei": ["Pojok salah satu sisi"],
  selimut: ["Pojok salah satu sisi"],
  "celana dalam": ["Bawah ban pinggang depan"],
  "bh/miniset": ["Ban bagian luar"],
  "kaos dalam": ["Ban bawah bagian dalam"],
  "pembalut kain": ["Sisi bawah"],
  "handuk mandi": ["Pojok salah satu sisi"],
  ciput: ["Bagian luar"],
  mukena: ["Atasan: lipit tengah bagian dalam ke bawah", "Bawahan: ban pinggang luar"],
  "kaos kaki": ["Ban karet bagian dalam"],
  "jaket/outer": ["Kerah belakang bagian dalam"],
  "celana panjang": ["Ban pinggang bagian luar"],
  sajadah: ["Pojok salah satu sisi"],
  sepatu: ["Alas bawah"],
  sandal: ["Alas bawah"],
};

export function nameTagPlacements(nama: string | undefined | null): string[] | null {
  return rules[(nama ?? "").trim().toLowerCase()] ?? null;
}
