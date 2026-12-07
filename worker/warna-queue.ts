import { checkDb, createServiceDb, type PhaseOneEnv } from "./phase-one";
import { analyzeWarna, shrinkForAi } from "./warna-ai";

export const warnaQueueName = "inventaris-pakaian-dev-warna";
const maxAttempts = 3;

export interface WarnaQueueMessage {
  body: { fotoId?: string };
  attempts?: number;
  ack(): void;
  retry?(): void;
}

export interface WarnaQueueBatch {
  queue?: string;
  messages: readonly WarnaQueueMessage[];
}

// Dipanggil setelah foto ready. Gagal antre tidak boleh menggagalkan simpan foto.
export async function enqueueWarnaAi(env: PhaseOneEnv, fotoId: string): Promise<void> {
  if (!env.WARNA_AI) return;
  try {
    await env.WARNA_AI.send({ fotoId });
  } catch (err) {
    console.error("Inventaris warna-ai enqueue failed", { name: (err as Error)?.name });
  }
}

async function analyzeFoto(env: PhaseOneEnv, fotoId: string): Promise<void> {
  const db = createServiceDb(env);
  const { data: foto, error } = await db
    .from("foto_pakaian")
    .select("id,pakaian_id,r2_key,status_upload")
    .eq("id", fotoId)
    .maybeSingle();
  checkDb(error);
  if (!foto || foto.status_upload !== "ready") return;

  const { data: item, error: itemError } = await db
    .from("pakaian")
    .select("warna_ai_status")
    .eq("id", foto.pakaian_id)
    .maybeSingle();
  checkDb(itemError);
  // Foto pertama yang ready menentukan hasil; foto berikutnya tidak menimpa hasil yang sudah ada.
  if (!item || item.warna_ai_status === "done") return;

  if (!env.PHOTOS || !env.AI || !env.IMAGES) throw new Error("Binding PHOTOS, AI, atau IMAGES belum terpasang.");
  const obj = await env.PHOTOS.get(foto.r2_key);
  if (!obj) throw new Error("Objek foto tidak ditemukan di R2.");

  const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());
  const small = await shrinkForAi(env.IMAGES, bytes);
  const warna = await analyzeWarna(env.AI, small);

  const { error: updateError } = await db
    .from("pakaian")
    .update({ warna_ai: warna, warna_ai_status: warna ? "done" : "unrecognized" })
    .eq("id", foto.pakaian_id);
  checkDb(updateError);
}

async function markFailed(env: PhaseOneEnv, fotoId: string): Promise<void> {
  try {
    const db = createServiceDb(env);
    const { data } = await db.from("foto_pakaian").select("pakaian_id").eq("id", fotoId).maybeSingle();
    if (data) await db.from("pakaian").update({ warna_ai_status: "failed" }).eq("id", data.pakaian_id);
  } catch (err) {
    console.error("Inventaris warna-ai mark failed error", { name: (err as Error)?.name });
  }
}

export async function handleWarnaQueue(batch: WarnaQueueBatch, env: PhaseOneEnv): Promise<void> {
  for (const msg of batch.messages) {
    const fotoId = msg.body?.fotoId;
    if (typeof fotoId !== "string" || !fotoId) {
      msg.ack();
      continue;
    }
    try {
      await analyzeFoto(env, fotoId);
      msg.ack();
    } catch (err) {
      console.error("Inventaris warna-ai failed", { fotoId, attempts: msg.attempts, message: String((err as Error)?.message ?? "").slice(0, 160) });
      if ((msg.attempts ?? 1) < maxAttempts && msg.retry) {
        msg.retry();
      } else {
        await markFailed(env, fotoId);
        msg.ack();
      }
    }
  }
}
