type Detector = {
  new (): { detect(source: HTMLCanvasElement): Promise<{ rawValue: string }[]> };
};

/** Read a local gallery image without sending its contents to a server. */
export async function readCodeImage(file: File): Promise<string> {
  if (!file.size || (file.type && !file.type.startsWith("image/"))) throw new Error("Pilih gambar QR dari galeri.");
  if (file.size > 16 * 1024 * 1024) throw new Error("Gambar terlalu besar. Gunakan gambar di bawah 16 MB.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try { await image.decode(); } catch { throw new Error("Gambar tidak dapat dibaca. Gunakan JPG atau PNG."); }
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height || width * height > 64_000_000) throw new Error("Ukuran gambar tidak didukung. Pangkas bagian QR lalu coba lagi.");
    const scale = Math.min(1, 2048 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Browser tidak dapat membaca gambar.");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const Native = (globalThis as typeof globalThis & { BarcodeDetector?: Detector }).BarcodeDetector;
    if (Native) {
      try {
        const codes = await new Native().detect(canvas);
        const value = codes.find(code => code.rawValue?.trim())?.rawValue;
        if (value) return value;
      } catch { /* Fallback QR untuk browser tanpa dekoder bawaan yang berfungsi. */ }
    }
    const { default: jsQR } = await import("jsqr");
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const qr = jsQR(pixels.data, pixels.width, pixels.height);
    if (!qr?.data) throw new Error("Kode tidak terbaca. Pilih gambar QR wali yang jelas dan tidak terpotong.");
    return qr.data;
  } finally { URL.revokeObjectURL(url); }
}
