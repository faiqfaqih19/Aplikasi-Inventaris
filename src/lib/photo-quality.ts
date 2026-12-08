// Pemeriksaan kualitas foto sederhana. Hanya peringatan, tidak memblokir simpan.
// ponytail: ambang tetap dari uji kecil; belum dikalibrasi dengan foto santri sungguhan.

export type PhotoWarning = "gelap" | "buram";

// Nilai luminansi rata-rata (0-255) di bawah ini dianggap gelap.
export const darkMeanThreshold = 60;
// Varians Laplacian di bawah ini dianggap buram.
export const blurVarianceThreshold = 40;

/** Rata-rata luminansi (0-255) dari piksel RGBA. */
export function meanLuma(rgba: Uint8ClampedArray): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    count++;
  }
  return count ? sum / count : 0;
}

/** Varians Laplacian dari luminansi; nilai rendah berarti tepi tajam sedikit (buram). */
export function laplacianVariance(gray: Float32Array, width: number, height: number): number {
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const lap = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i];
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  if (!n) return 0;
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

export function checkPhotoQuality(rgba: Uint8ClampedArray, width: number, height: number): PhotoWarning[] {
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; p < gray.length; p++, i += 4) {
    gray[p] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  }
  const warnings: PhotoWarning[] = [];
  if (meanLuma(rgba) < darkMeanThreshold) warnings.push("gelap");
  if (laplacianVariance(gray, width, height) < blurVarianceThreshold) warnings.push("buram");
  return warnings;
}
