import { useId } from "react";
import "./ClothingRules.css";

const ketentuanBusana = [
  "Menutup aurat.",
  "Bahan tidak tipis dan tembus pandang/menerawang.",
  "Tidak ketat atau membentuk lekuk tubuh.",
  "Tidak bertuliskan atau bergambar yang kurang sopan.",
  "Tidak menyerupai pakaian yang biasa digunakan oleh laki-laki.",
  "Pakaian keluar (jubah/jilbab) tidak berwarna terang atau mencolok, tidak banyak hiasan, tidak berbahan jersey/kaos.",
  "Tidak menyerupai pakaian wanita kafir.",
  "Dipakai bukan dengan maksud untuk memamerkannya.",
  "Santri wajib memakai jilbab dengan panjang minimal sampai menutup siku (tidak berkerut dan tidak ada belahan).",
  "Santri wajib memakai kaos kaki hingga menutup betis, dengan warna polos (tidak bermotif) dan tidak mencolok.",
  "Santri tidak diperbolehkan menggunakan bros atau pin yang berukuran besar dan atau bermotif mencolok pada jilbab.",
];
const ketentuanPakaian = [
  "Tetap berpakaian sopan di dalam kamar.",
  "Melepas pakaian (baju, rok, jilbab, mukena) di dalam kamar, tidak boleh di luar kamar atau sambil berjalan.",
  "Memakai celana panjang ketika tidur dan untuk dalaman ketika memakai jubah atau rok.",
  "Santri hanya diperbolehkan untuk membawa pakaian ke pesantren sesuai dengan jumlah yang ditentukan. Jika hendak menukarnya dengan pakaian lain dari rumah, maka diperbolehkan dengan izin kepada musyrifah kamar masing-masing. (Terkait ketentuan jumlah pakaian dapat dilihat di buku panduan masuk santri baru).",
  "Santri tidak diperbolehkan meminjam pakaian teman kecuali dengan alasan yang dapat diterima dan diberikan izin oleh musyrifah kamar.",
  "Santri tidak diperbolehkan menggunakan make up, parfum dan wewangian sejenis lainnya (termasuk hand & body lotion / hair serum yang wanginya cukup menyengat).",
  "Santri tidak diperbolehkan menggunakan produk 'men' yang ditujukan untuk laki-laki.",
  "Santri tidak diperbolehkan menggunakan pembalut sekali pakai.",
  "Santri tidak diperbolehkan memotong rambut menyerupai potongan rambut laki-laki.",
  "Santri tidak diperbolehkan memberi warna/menyemir rambut.",
];
const ketentuanBarang = [
  "Santri tidak mengenakan atau membawa barang-barang berharga/mewah dan juga barang yang membawa madharat ke lingkungan pesantren.",
  "Barang-barang yang dipakai adalah barang yang sederhana, walaupun mampu membeli jenis lain yang mahal.",
  "Perhiasan emas yang diperbolehkan untuk dipakai hanyalah anting-anting. Jika memakai perhiasan emas lainnya, maka wajib dititipkan kepada ustadzah Pembina Bagian Humas & Keamanan.",
  "Tidak membawa buku novel, komik, kumpulan cerpen, tabloid, majalah, dan media cetak lainnya. Jika membawa buku bacaan ilmiah dari rumah, maka wajib izin dan meminta cap kepada pembina terlebih dahulu.",
];

type Props = {
  onContinue: () => void;
  categories?: ReadonlyArray<{ nama: string; aktif?: boolean; batas_jumlah?: number | null }>;
};

export function ClothingRules({ onContinue, categories = [] }: Props) {
  const id = useId();
  const limits = categories.filter(c => c.aktif !== false && c.batas_jumlah !== undefined);
  return (
    <section className="clothing-rules" lang="id" aria-labelledby={id}>
      <p className="clothing-rules__label">Panduan pendataan</p>
      <h2 id={id}>Panduan sebelum pendataan</h2>
      <p>Baca kedua bagian, lalu gulir ke bawah untuk melanjutkan.</p>
      <section>
        <header><small>Bagian 1 dari 2</small><h3>Ketentuan Pakaian Santri</h3></header>
        <ol>
          <li>Setiap santri harus berpakaian sopan dan sesuai dengan syariat Islam dengan ketentuan sebagai berikut :
            <ol type="a">{ketentuanBusana.map(text => <li key={text}>{text}</li>)}</ol>
          </li>
          {ketentuanPakaian.map((text, index) => <li key={text}>{text}
            {index === 3 && limits.length > 0 && <details><summary>Lihat batas per kategori</summary>
              <dl>{limits.map(c => <div key={c.nama}><dt>{c.nama}</dt><dd>{c.batas_jumlah ?? "Tanpa batas"}</dd></div>)}</dl>
            </details>}
          </li>)}
        </ol>
      </section>
      <section>
        <header><small>Bagian 2 dari 2</small><h3>Ketentuan Barang Berharga</h3></header>
        <ol>{ketentuanBarang.map(text => <li key={text}>{text}</li>)}</ol>
      </section>
      <button type="button" className="button primary" onClick={onContinue}>Lanjut ke input pakaian</button>
    </section>
  );
}
