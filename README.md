# Inventaris Pakaian Santri

Fondasi pengembangan aplikasi web pendataan pakaian. React, TypeScript, Vite, dan Tailwind berjalan dengan Cloudflare Workers Static Assets. Worker menangani rute `/api/*`, Supabase menangani Auth dan PostgreSQL, R2 menyimpan foto utama, dan Cloudflare Queues akan menyalin foto ke Google Drive.

## Mulai pengembangan lokal

Gunakan Node.js 26.13 atau versi 26 yang lebih baru serta npm. Pada Mac Apple Silicon, Supabase sudah dikonfigurasi untuk menggunakan runtime native ketika Docker atau Podman tidak tersedia.

```sh
npm ci
npm run db:start
npm run dev
```

| Layanan | Alamat lokal |
| --- | --- |
| Halaman web | http://127.0.0.1:5173/ |
| Pemeriksaan Worker | http://127.0.0.1:5173/api/health |
| Supabase API dan Auth | http://127.0.0.1:54321/ |
| Supabase Studio | http://127.0.0.1:54323/ |
| Mailpit | http://127.0.0.1:54324/ |

Untuk memaksa runtime native pada Apple Silicon, jalankan `npm run db:start -- --runtime native`. Untuk berhenti, tekan `Ctrl+C` di terminal frontend, lalu jalankan `npm run db:stop`.

## Variabel lokal

Salin `.env.example` menjadi `.env.local` dan `.dev.vars.example` menjadi `.dev.vars` pada instalasi baru. Ambil URL dan kunci lokal dari `npm run db:status`. Simpan hanya URL dan publishable key di variabel `VITE_*`. Kunci Supabase yang bersifat rahasia, kredensial R2, dan kredensial Drive hanya digunakan dari sisi server. Untuk Worker yang dideploy, simpan rahasia melalui fasilitas Workers Secrets. Simpan file kredensial sementara di `.local/`. Git mengabaikan semua file nilai lokal tersebut.

Supabase lokal mematikan pendaftaran mandiri dan mewajibkan pemberian akses Data API secara eksplisit untuk tabel baru. Proyek Supabase yang di-host tidak diubah oleh perintah lokal di atas.

## Data uji

`samples/santri.csv` memuat 12 santri fiktif di tiga kamar, dengan kode unik. Berkas datar ini menjadi masukan untuk menguji fitur impor setelah dibuat. Foto uji lokal dipisahkan dari data santri.

Kategori awal yang direncanakan adalah seragam sekolah, olahraga, harian, tidur, ibadah, kerudung/jilbab, jaket/sweater, dan lainnya.

## Cloudflare dan Google Drive

| Sumber daya pengembangan | Nama |
| --- | --- |
| Worker | `inventaris-pakaian-dev` |
| R2 privat | `inventaris-pakaian-dev-foto` |
| Antrean salinan | `inventaris-pakaian-dev-drive` |
| Antrean untuk pekerjaan gagal | `inventaris-pakaian-dev-drive-dlq` |

`cloudflare.config.ts` mendefinisikan binding bucket dan produsen antrean. Hubungkan consumer dan antrean gagal saat fitur penyalinan Drive diimplementasikan. Pengembangan memakai simulasi R2 lokal secara default. Bucket cloud mengizinkan CORS untuk `http://127.0.0.1:5173` dan `http://localhost:5173` melalui metode GET, HEAD, dan PUT. Untuk menguji URL bertanda tangan, gunakan token S3 pengembangan yang dibatasi ke bucket dev. Jika memakai CLI untuk akun Cloudflare, pastikan identitas di `npm run cf -- auth whoami` cocok sebelum deploy.

Klien OAuth lokal Inventaris menggunakan cakupan `drive.file` dan redirect `http://127.0.0.1:8765/oauth/google/callback` untuk pengujian pengelola. Folder pengujian Drive bersifat privat. Gunakan `GOOGLE_DRIVE_ROOT_FOLDER_ID` untuk menentukan folder pengembangan. Saat Google OAuth eksternal berstatus Testing, refresh token Drive berakhir setelah tujuh hari. Rilis produksi memerlukan klien dan redirect produksi serta konfigurasi publikasi OAuth yang sesuai.

## Pemeriksaan sebelum perubahan

```sh
npm run typecheck
npm run build
```
