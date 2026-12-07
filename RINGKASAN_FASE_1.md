# Ringkasan Fase 1 · Aplikasi Inventaris Pakaian Santri

**2 Desember 2026** · **Selesai di lingkungan pengembangan lokal** · Commit `c6e5c9b`

Fase 1 membangun fondasi data dan akses petugas dengan Supabase Auth, PostgreSQL, dan Cloudflare Workers. Tiga subagen OpenAI GPT‑6 Luna membantu pengerjaan migrasi, antarmuka, dan pengujian. R2 privat menjadi penyimpanan utama foto dan Google Drive pribadi pengelola menjadi tempat arsip.

## Fitur yang sudah berjalan

| Pengguna | Akses dan tindakan |
| --- | --- |
| Admin | Kelola santri, kamar, kategori pakaian, akun petugas, dan penugasan musyrifah. Impor CSV, nonaktifkan akun, dan atur ulang kata sandi. |
| Koordinator | Lihat daftar santri dan kamar seluruh pondok. |
| Musyrifah | Lihat kamar yang ditugaskan beserta santrinya. |

Aturan akses berlaku di API Worker dan melalui Row Level Security pada 10 tabel Supabase. Perubahan data utama tercatat di audit log. Impor CSV memakai kolom `kode,nama,kelas,kamar`. Baris valid disimpan, sementara kode duplikat, kamar yang tidak dikenal, dan format keliru dilaporkan per baris.

## Pengujian

- **9 pemeriksaan integrasi lulus.** Pengujian mencakup penolakan akses lintas kamar, pencabutan sesi setelah logout, dan perubahan akses saat santri dipindahkan ke kamar lain.
- Chrome desktop digunakan untuk menguji pergantian peran admin ke musyrifah. Impor ulang melaporkan **12 duplikat** tanpa menambah data.
- Pemeriksaan TypeScript, build, audit npm, dan Supabase Advisor lulus.
- Akses HTTP ke file kredensial di server pengembangan sudah ditutup. Pemeriksaan ulang memastikan file ditolak dan nilai rahasia tidak masuk ke hasil build.

## Mencoba aplikasi

Buka [aplikasi lokal](http://127.0.0.1:5173/). Tersedia **12 santri fiktif, 3 kamar, 8 kategori, dan 5 akun petugas**. Coba `admin@inventaris.test`, `koordinator@inventaris.test`, atau `musyrifah01@inventaris.test`. Kata sandi demo tersedia di file lokal `.local/demo-credentials.json`.

Jika layanan lokal berhenti atau data demo perlu disiapkan kembali, ikuti [README proyek](README.md). Berkas uji impor tersedia di [samples/santri.csv](samples/santri.csv).

## Status dan tahap berikutnya

Implementasi dan migrasi Fase 1 berada di lingkungan lokal, dengan commit tersimpan di Git lokal. Fase 2 mencakup penambahan data pakaian, pengambilan dan kompresi foto di HP, unggah ke R2 privat, serta galeri per santri.
