// Analisis warna baju lewat Workers AI. Modul murni (tanpa impor) agar bisa diuji langsung di Node.
export const warnaAiModel = "@cf/mistralai/mistral-small-3.1-24b-instruct";

const daftarWarna = ["Putih", "Hitam", "Abu-abu", "Merah", "Biru", "Hijau", "Kuning", "Coklat", "Ungu", "Jingga"];
const inggris = new Map([
  ["white", "Putih"], ["black", "Hitam"], ["gray", "Abu-abu"], ["grey", "Abu-abu"], ["red", "Merah"],
  ["blue", "Biru"], ["green", "Hijau"], ["yellow", "Kuning"], ["brown", "Coklat"], ["purple", "Ungu"], ["orange", "Jingga"],
]);
// Ejaan lain yang sering dijawab model: Cokelat (= Coklat), Oranye (= Jingga), Abu abu (= Abu-abu).
const sinonim = new Map([["cokelat", "Coklat"], ["oranye", "Jingga"], ["abu abu", "Abu-abu"]]);
const prompt = "Apa warna utama baju ini? Jawab satu kata warna Indonesia saja.";

export type AiRunner = { run(model: string, input: Record<string, unknown>): Promise<unknown> };
export type ImageTransformer = {
  input(stream: ReadableStream<Uint8Array>): {
    transform(options: { width: number; height: number; fit: "scale-down" }): {
      output(options: { format: "image/webp"; quality: number }): Promise<{ response(): Response }>;
    };
  };
};

// Hanya terima satu kata warna dari daftar. Jawaban lain (kalimat, "Ungu tua dan biru", kosong) ditolak.
export function normalizeWarna(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().replace(/[.!?"'`]+$/, "").toLowerCase();
  return daftarWarna.find((w) => w.toLowerCase() === key) ?? sinonim.get(key) ?? inggris.get(key) ?? null;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function analyzeWarna(ai: AiRunner, webp: Uint8Array): Promise<string | null> {
  const res = (await ai.run(warnaAiModel, {
    messages: [{
      role: "user",
      content: [
        { type: "text", text: prompt },
        { type: "image_url", image_url: { url: `data:image/webp;base64,${toBase64(webp)}` } },
      ],
    }],
    max_tokens: 16,
    temperature: 0,
  })) as { choices?: { message?: { content?: unknown } }[] } | null;
  return normalizeWarna(res?.choices?.[0]?.message?.content);
}

// Salinan kecil untuk AI: maksimal 512 px, tanpa diperbesar, WebP. Foto asli tidak pernah dikirim ke AI.
export async function shrinkForAi(images: ImageTransformer, bytes: Uint8Array): Promise<Uint8Array> {
  const result = await images
    .input(new Blob([bytes.slice()]).stream())
    .transform({ width: 512, height: 512, fit: "scale-down" })
    .output({ format: "image/webp", quality: 70 });
  return new Uint8Array(await result.response().arrayBuffer());
}
