import type { PostgrestError } from "@supabase/supabase-js";
import { authorize, checkDb, createServiceDb, fail, HttpError, respond, type PhaseOneEnv } from "./phase-one";
import { hasUsablePhoto, stalePendingMs } from "./phase-two";

const tanggalMasuk = "2026-12-31";
const masuk = Date.parse(`${tanggalMasuk}T00:00:00+07:00`);
const hari = 86400000;
const batasFoto = 3;
// Wali memindai QR lama (teks T-0000) atau QR baru dari admin. Santri hanya tak bisa memindai bila kodenya
// bukan format lama DAN tidak punya QR baru.
const legacyCode = /^T-[0-9]{4}$/;
type Student = { id: string; kode: string; nama: string; kamar_id: string; status_pendataan: string; updated_at: string };
type Clothing = { santri_id: string; created_at: string; foto_pakaian: { status_upload: string; created_at: string }[] };
type Input = { santri: Student[]; pakaian: Clothing[]; qr: ReadonlySet<string> }; // Hanya pakaian aktif.
type Hit = { student: Student; keterangan: string; priority: number };

function summarize(kode: string, judul: string, keterangan: string, tingkat: 'tinggi' | 'sedang', hits: Hit[]) {
  const rooms = new Map<string, number>();
  for (const { student } of hits) rooms.set(student.kamar_id, (rooms.get(student.kamar_id) ?? 0) + 1);
  hits.sort((a, b) => b.priority - a.priority || a.student.kode.localeCompare(b.student.kode));
  return { kode, judul, keterangan, tingkat, jumlah: hits.length,
    contoh: hits.slice(0, 5).map(({ student: { id: santri_id, kode, nama, kamar_id }, keterangan }) => ({ santri_id, kode, nama, kamar_id, keterangan })),
    per_kamar: [...rooms].map(([kamar_id, jumlah]) => ({ kamar_id, jumlah })).sort((a, b) => b.jumlah - a.jumlah || a.kamar_id.localeCompare(b.kamar_id)),
  };
}

export function buildAttention({ santri, pakaian, qr }: Input, now: Date) {
  const time = now.getTime();
  const before = time < masuk;
  // Selisih tanggal kalender: titik acuan sudah tepat tengah malam WIB.
  const days = 0 - Math.floor((time - masuk) / hari);
  const photos = new Map<string, { bad: number; missing: number }>();
  for (const row of pakaian) {
    const counts = photos.get(row.santri_id) ?? { bad: 0, missing: 0 };
    if (row.foto_pakaian.some(f => f.status_upload === 'failed' || (f.status_upload === 'pending' && time - Date.parse(f.created_at) > stalePendingMs))) counts.bad++;
    if (!before && time - Math.max(masuk, Date.parse(row.created_at)) > batasFoto * hari && !hasUsablePhoto(row.foto_pakaian, time)) counts.missing++;
    photos.set(row.santri_id, counts);
  }
  const empty: Hit[] = [], noQr: Hit[] = [], bad: Hit[] = [], waiting: Hit[] = [], missing: Hit[] = [];
  for (const student of santri) {
    const age = time - Date.parse(student.updated_at);
    if (student.status_pendataan === 'belum_dimulai') empty.push({ student, priority: age, keterangan: 'Wali belum mulai mengisi pakaian' });
    if (!legacyCode.test(student.kode) && !qr.has(student.id)) noQr.push({ student, priority: age, keterangan: 'Kode bukan format T-0000 dan belum ada QR wali' });
    if (student.status_pendataan === 'menunggu_verifikasi' && age > 3 * hari) waiting.push({ student, priority: age, keterangan: `Sudah ${Math.floor(age / hari)} hari menunggu verifikasi` });
    const counts = photos.get(student.id);
    if (counts?.bad) bad.push({ student, priority: counts.bad, keterangan: `Foto bermasalah pada ${counts.bad} pakaian` });
    if (counts?.missing) missing.push({ student, priority: counts.missing, keterangan: `${counts.missing} pakaian belum difoto` });
  }
  const items = [
    summarize('wali_belum_mengisi', 'Wali belum mengisi pakaian', 'Hubungi wali yang belum memulai pendataan.', days <= 7 ? 'tinggi' : 'sedang', empty),
    summarize('tanpa_qr_wali', 'Santri tidak dapat dipindai', 'Perbaiki kode santri (format T-0000) atau terbitkan QR wali baru.', before ? 'tinggi' : 'sedang', noQr),
    summarize('foto_bermasalah', 'Foto gagal atau macet', 'Periksa unggahan foto yang gagal atau tertunda lebih dari 10 menit.', 'tinggi', bad),
    summarize('verifikasi_lama', 'Verifikasi menunggu lama', 'Periksa pendataan yang menunggu verifikasi lebih dari 3 hari.', 'sedang', waiting),
  ];
  if (!before) items.push(summarize('belum_difoto_lama', 'Pakaian belum difoto lebih dari 3 hari', 'Ambil foto pakaian yang telah melewati batas waktu.', 'tinggi', missing));
  return { tanggal_masuk: tanggalMasuk, fase: before ? 'sebelum_masuk' : 'setelah_masuk', hari_ke_masuk: days, batas_belum_difoto_hari: batasFoto, dihitung_pada: now.toISOString(), items };
}

async function listAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: PostgrestError | null }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await page(from, from + 499);
    checkDb(error);
    rows.push(...data ?? []);
    if (!data || data.length < 500) return rows;
  }
}

export async function phaseAttention(request: Request, pathname: string, env: PhaseOneEnv) {
  if (pathname !== '/api/perhatian') return null;
  if (request.method !== 'GET') return fail(405, 'Metode tidak tersedia.');
  try {
    const { db, profile } = await authorize(request, env);
    if (profile.role !== 'admin') return fail(403, 'Hanya admin yang dapat membaca panel ini.');
    // Daftar santri ber-QR dibaca lewat service role (RPC khusus), hanya setelah peran admin dipastikan.
    const service = createServiceDb(env);
    const [santri, pakaian, credentials] = await Promise.all([
      listAll((a, b) => db.from('santri').select('id,kode,nama,kamar_id,status_pendataan,updated_at').order('id').range(a, b)),
      listAll((a, b) => db.from('pakaian').select('santri_id,created_at,foto_pakaian(status_upload,created_at)').eq('status', 'aktif').order('id').range(a, b)),
      // Fungsi khusus (SECURITY DEFINER) hanya mengembalikan santri_id; tabel kredensial tetap tertutup.
      service.rpc('santri_dengan_qr_wali'),
    ]);
    checkDb(credentials.error);
    return respond(buildAttention({ santri, pakaian, qr: new Set<string>(credentials.data ?? []) }, new Date()));
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.message);
    return fail(500, 'Panel perhatian belum dapat dimuat.');
  }
}
