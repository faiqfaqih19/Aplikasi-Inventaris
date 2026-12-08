import { checkPhotoQuality, type PhotoWarning } from "./photo-quality";

export type CompressedPhoto = {
  blob: Blob;
  mimeType: "image/webp";
  sizeBytes: number;
  width: number;
  height: number;
  checksum: string;
  previewUrl: string;
  warnings: PhotoWarning[];
};

const maxPhotoBytes = 1_000_000;
const maxDimensionSteps = [1600, 1280, 1024, 800];
const qualitySteps = [0.82, 0.72, 0.62, 0.5];

async function canvasToWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Browser gagal mengompresi foto ke format WebP."));
          return;
        }
        resolve(blob);
      },
      "image/webp",
      quality,
    );
  });
}

async function sha256Hex(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function compressPhotoToWebp(file: File): Promise<CompressedPhoto> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Pilih berkas gambar yang valid (JPG, PNG, atau WebP).");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    bitmap = await createImageBitmap(file);
  }

  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas tidak tersedia di browser ini.");

    for (const maxDim of maxDimensionSteps) {
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.width = width;
      canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);

      for (const quality of qualitySteps) {
        const blob = await canvasToWebp(canvas, quality);
        if (blob.size > 0 && blob.size <= maxPhotoBytes) {
          const checksum = await sha256Hex(blob);
          // Pemeriksaan dari piksel canvas yang sama dengan hasil kompresi. Hanya peringatan.
          const pixels = ctx.getImageData(0, 0, width, height).data;
          const warnings = checkPhotoQuality(pixels, width, height);
          return {
            blob,
            mimeType: "image/webp",
            sizeBytes: blob.size,
            width,
            height,
            checksum,
            previewUrl: URL.createObjectURL(blob),
            warnings,
          };
        }
      }
    }

    throw new Error("Foto masih melebihi 1 MB setelah dikompresi. Ambil ulang foto dengan pencahayaan lebih jelas.");
  } finally {
    bitmap.close();
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}
