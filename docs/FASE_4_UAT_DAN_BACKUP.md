# Fase 4 · Pengujian Penerimaan (UAT) dan Prosedur Backup/Restore

Dokumen ini merangkum daftar periksa **User Acceptance Testing (UAT)** Fase 4 berdasarkan PRD Bagian 14 serta prosedur operasional **Backup dan Restore** untuk database PostgreSQL Supabase dan bucket Cloudflare R2.

---

## 1. Ringkasan Checklist UAT Fase 4 (Sesuai PRD Bagian 14)

| No | Skenario UAT | Kriteria Lulus | Cakupan Pengujian |
| --- | --- | --- | --- |
| 1 | **Impor Santri** | Admin mengimpor 314 santri; duplikasi kode ditolak dan dilaporkan per baris tanpa menambah data ganda. | `test:phase1` + UI Impor CSV |
| 2 | **Akses Lintas Kamar** | Musyrifah Kamar 01 ditolak (`403`/`404`) saat mengakses API santri, pakaian, maupun berkas foto Kamar 02 walaupun mengetahui ID/URL-nya. | `test:phase4` |
| 3 | **Kompresi & Kualitas Foto** | Foto asli ~6 MB dikompresi di klien menjadi WebP `<= 1.000.000` byte tanpa menghilangkan ciri pakaian penting. | Uji manual perangkat seluler + `src/lib/image.ts` |
| 4 | **Validasi Ukuran Server** | Unggahan langsung ke `/api/uploads/:id/file` berukuran `> 1.000.000` byte ditolak server (`400`/`413`) dan status foto tidak menjadi `ready`. | `test:phase4` |
| 5 | **Ketahanan Jaringan Putus** | Unggahan yang gagal tetap berstatus `pending`/`failed` dan dapat dicoba ulang dengan aman tanpa duplikasi data foto. | `test:phase2` + uji jaringan lemah |
| 6 | **Identitas Saat Unggah** | Sebelum memotret/mengunggah, petugas melihat nama, kode, dan kamar santri; foto tersimpan pada santri yang dipilih. | Uji UI galeri santri |
| 7 | **Pencarian & Filter** | Pencarian berdasarkan nama, kode, kamar, kategori, dan status hanya menampilkan data sesuai cakupan hak akses peran. | `test:phase3` |
| 8 | **Verifikasi & Revisi** | Pengembalian status (`perlu_perbaikan`) wajib memiliki catatan; perubahan/penambahan pakaian pada santri `terverifikasi` otomatis mengembalikan status agar diperiksa ulang. | `test:phase3` & `test:phase4` |
| 9 | **Ekspor Laporan CSV** | `GET /api/export/csv` mengembalikan `200` (`text/csv`) untuk `admin` dan `koordinator`, menolak `403` untuk `musyrifah`, dan `401` tanpa token. | `test:phase4` |
| 10 | **Sinkronisasi Drive (Fase 5)** | R2 tetap menerima foto saat Drive bermasalah; status `pending`/`failed` terpantau; retry memulihkan tanpa salinan ganda. | Dijadwalkan pada Fase 5 |
| 11 | **Backup & Restore** | Sampel data santri, metadata, dan berkas foto R2 dapat dicadangkan serta dipulihkan kembali secara utuh. | Prosedur Bagian 2 & 3 |
| 12 | **Audit Trail** | Setiap perubahan data utama, verifikasi, dan pengarsipan mencatat aktor dan waktu kejadian; log hanya dapat diakses `admin`. | `test:phase3` |

### Cara Menjalankan Tes Integrasi Fase 4

Pastikan layanan lokal aktif (`npm run db:start`, `npm run db:migrate`, `npm run demo:setup`, dan `npm run dev`), lalu jalankan:

```sh
npm run test:phase4
```

---

## 2. Prosedur Backup & Restore Database PostgreSQL (Supabase)

> **Catatan Penting:** Arsip Google Drive hanya menyimpan salinan foto dan **bukan** pengganti backup database. Cadangan PostgreSQL wajib mencakup skema, kebijakan RLS, fungsi/trigger, dan data tabel.

### A. Backup Lokal (Pengembangan & Verifikasi Pra-Rilis)

Gunakan CLI Supabase lokal untuk mengekspor skema maupun data ke direktori scratch atau lokasi cadangan aman:

```sh
# 1. Dump skema (DDL, RLS, fungsi, trigger)
npx supabase db dump --local -f /Users/faiqfaqihalfaruq74gmail.com/.hermes/cache/scratch/inventaris-schema-backup.sql

# 2. Dump data saja (khusus skema public)
npx supabase db dump --local --data-only -s public -f /Users/faiqfaqihalfaruq74gmail.com/.hermes/cache/scratch/inventaris-data-backup.sql
```

**Hasil Uji Dump Skema Lokal:**
- Perintah `npx supabase db dump --local -f /Users/faiqfaqihalfaruq74gmail.com/.hermes/cache/scratch/inventaris-schema-backup.sql` telah diuji pada stack lokal (`127.0.0.1:54322`) dan berhasil menghasilkan berkas SQL berukuran ~43 KB.

### B. Backup Produksi (Supabase Cloud)

1. **Backup Terkelola (Supabase Dashboard):**
   - Aktifkan *Daily Backups* atau *Point-in-Time Recovery (PITR)* pada proyek Supabase produksi.
2. **Backup Manual via `pg_dump` / Supabase CLI:**
   - Ambil *Connection String* (Direct Connection / Session Mode) dari Supabase Dashboard.
   - Simpan cadangan terenkripsi di luar server aplikasi:
   ```sh
   # Backup format custom (direkomendasikan untuk restore selektif/cepat)
   pg_dump "$SUPABASE_DB_URL" \
     --format=custom \
     --no-owner \
     --no-acl \
     --schema=public \
     --file="backup-inventaris-$(date +%Y%m%d-%H%M%S).dump"
   ```
   - Untuk menyertakan data autentikasi (`auth.users` dan relasi `profiles`), koordinasikan backup penuh proyek melalui Supabase Dashboard / `supabase db dump --linked` agar UUID pengguna tetap sinkron.

### C. Prosedur Restore Database

1. **Hentikan sementara penulisan aplikasi** (aktifkan mode pemeliharaan pada Worker atau batasi akses API) untuk mencegah inkonsistensi selama pemulihan.
2. **Pulihkan pada database target / staging terlebih dahulu** untuk verifikasi:
   ```sh
   # Restore dari berkas custom dump
   pg_restore \
     --dbname="$TARGET_DB_URL" \
     --clean \
     --if-exists \
     --no-owner \
     --no-acl \
     backup-inventaris-YYYYMMDD-HHMMSS.dump
   ```
   Atau jika menggunakan berkas `.sql` hasil `supabase db dump`:
   ```sh
   psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -f inventaris-schema-backup.sql
   psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -f inventaris-data-backup.sql
   ```
3. **Verifikasi Pasca-Restore:**
   - Periksa jumlah baris tabel utama (`kamar`, `santri`, `kategori_pakaian`, `pakaian`, `foto_pakaian`, `verifikasi`, `audit_log`).
   - Jalankan `npm run test:phase1` sampai `npm run test:phase4` pada lingkungan staging untuk memastikan RLS dan API berfungsi normal.

---

## 3. Prosedur Backup & Restore Bucket Cloudflare R2

Bucket R2 (`inventaris-pakaian-dev-foto` / bucket produksi) bersifat **privat** dan menyimpan objek foto dengan pola key:
`santri/{santri_id}/pakaian/{pakaian_id}/{foto_id}.{ext}`

### A. Persiapan Akses S3-Compatible (rclone)

Gunakan **R2 API Token** dengan izin *Object Read & Write* (atau *Read-Only* untuk akun backup) dan konfigurasikan `rclone` (simpan kredensial di luar repositori Git):

```ini
# ~/.config/rclone/rclone.conf
[r2-inventaris]
type = s3
provider = Cloudflare
access_key_id = <R2_ACCESS_KEY_ID>
secret_access_key = <R2_SECRET_ACCESS_KEY>
endpoint = https://<CF_ACCOUNT_ID>.r2.cloudflarestorage.com
acl = private
```

### B. Backup Bucket R2

Sinkronkan seluruh objek dari bucket R2 ke penyimpanan cadangan (misalnya NAS lokal terenkripsi atau bucket cadangan terpisah):

```sh
rclone sync r2-inventaris:inventaris-pakaian-prod-foto /path/aman/backup-r2-foto/$(date +%Y%m%d) \
  --checksum \
  --transfers 8 \
  --log-file="rclone-backup-$(date +%Y%m%d).log" \
  --log-level INFO
```

> **Tips:** Gunakan `--copy` alih-alih `--sync` jika ingin mempertahankan riwayat objek yang terhapus pada direktori arsip lokal, atau aktifkan **Object Versioning** pada bucket R2.

### C. Restore Bucket R2

Jika terjadi kehilangan objek atau migrasi bucket:

1. Pulihkan berkas dari direktori backup ke bucket target:
   ```sh
   rclone copy /path/aman/backup-r2-foto/YYYYMMDD r2-inventaris:inventaris-pakaian-prod-foto \
     --checksum \
     --transfers 8 \
     --log-file="rclone-restore-$(date +%Y%m%d).log" \
     --log-level INFO
   ```
2. **Verifikasi Pasca-Restore:**
   - Ambil sampel `foto_pakaian` berstatus `ready` dari database yang dipulihkan.
   - Uji akses `GET /api/foto/:id/file` melalui Worker dengan akun berizin (`admin`, `koordinator`, atau `musyrifah` kamar terkait) dan pastikan gambar tampil dengan `Content-Type` yang sesuai (`image/webp`, `image/jpeg`, atau `image/png`).
   - Pastikan konsistensi antara `r2_key` di tabel `foto_pakaian` dan objek yang ada di bucket R2.
