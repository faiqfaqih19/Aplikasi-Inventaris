import { useId, useRef, useState } from "react";
import { BookOpen } from "lucide-react";
import { formatCategoryLimit } from "../lib/category-limit";
import "./ClothingRules.css";

// ponytail: daftar istilah panduan yang disetujui; tandai istilah baru di sini saat panduan berubah.
const foreign = /\b(jersey|make up|hand & body lotion|hair serum|men|outer|miniset)\b/gi;
const foreignWords = /^(jersey|make up|hand & body lotion|hair serum|men|outer|miniset)$/i;
const italicize = (text: string) => text.split(foreign).map((part, index) =>
  foreignWords.test(part) ? <i lang="en" key={index}>{part}</i> : part,
);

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
  "Santri hanya diperbolehkan untuk membawa pakaian ke pesantren sesuai dengan jumlah yang ditentukan untuk tiap kategori. Jumlah seragam sekolah menyesuaikan kebutuhan. Jika hendak menukarnya dengan pakaian lain dari rumah, maka diperbolehkan dengan izin kepada musyrifah kamar masing-masing. (Terkait ketentuan jumlah pakaian dapat dilihat di buku panduan masuk santri baru).",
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

// ponytail: acknowledgement lasts for this page visit; no persistence across reloads.
const acknowledged = new Set<string>();

type Props = {
  onContinue: () => void;
  reminderKey?: string;
  categories?: ReadonlyArray<{ nama: string; aktif?: boolean; batas_jumlah?: number | null }>;
};

export function ClothingRules({ onContinue, reminderKey, categories = [], paged = false, canAdvance = true }: Props & { paged?: boolean; canAdvance?: boolean }) {
  const [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const reminder = useRef<HTMLDialogElement>(null);
  const continueEntry = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!reminderKey || acknowledged.has(reminderKey)) return onContinue();
    event.currentTarget.focus();
    reminder.current?.showModal();
  };
  const nameTagReminder = reminderKey && <dialog ref={reminder} className="name-tag-reminder" aria-labelledby={`${id}-tag-title`} aria-describedby={`${id}-tag-text`}>
    <h2 id={`${id}-tag-title`}>Pengingat Label Nama</h2>
    <p id={`${id}-tag-text`}>Mohon pasang label nama santri (<i lang="en">name tag</i>) pada setiap pakaian sebelum dicatat agar tidak tertukar.</p>
    <button type="button" className="button primary" onClick={() => {
      acknowledged.add(reminderKey);
      reminder.current?.close();
      onContinue();
    }}>Saya mengerti</button>
  </dialog>;
  const limits = categories.filter(c => c.aktif !== false && c.batas_jumlah !== undefined);
  const remainingRules = ketentuanPakaian.map((text, index) => <li key={text}>{italicize(text)}
            {index === 3 && limits.length > 0 && <details><summary>Lihat batas per kategori</summary>
              <dl>{limits.map(c => <div key={c.nama}><dt>{italicize(c.nama)}</dt><dd>{formatCategoryLimit(c.nama, c.batas_jumlah ?? null)}</dd></div>)}</dl>
            </details>}
          </li>);
  if (paged) {
    const title = ["Ketentuan Pakaian Santri", "Ketentuan Barang Berharga", "Ketentuan Pakaian Santri (Lanjutan)"][step];
    function navigate(next: number) {
      setStep(next);
      requestAnimationFrame(() => {
        heading.current?.focus({ preventScroll: true });
        heading.current?.scrollIntoView({ block: "start" });
      });
    }
    return <section data-guide-step={step + 1} className="clothing-rules clothing-rules--paged" lang="id" aria-labelledby={id}>
      <div className="rules-banner"><BookOpen aria-hidden="true" size={20} /><small>Panduan pendataan</small>
        <h2>Panduan Sebelum Pendataan</h2><p>Baca poin 1–{[11, 4, 10][step]} sebelum melanjutkan.</p>
      </div>
      <header key={step}><small>Bagian {step + 1} dari 3 · Gulir ke bawah, lalu ketuk {step < 2 ? "Selanjutnya" : "Lanjut ke input pakaian"}</small><h3 ref={heading} tabIndex={-1} id={id}>{title}</h3></header>
      {step === 0 && <p>Setiap santri harus berpakaian sopan dan sesuai dengan syariat Islam dengan ketentuan sebagai berikut :</p>}
      <ol>{step === 2 ? remainingRules : (step === 0 ? ketentuanBusana : ketentuanBarang).map(text => <li key={text}>{italicize(text)}</li>)}</ol>
      {nameTagReminder}
      <div className="rules-navigation">
        {step > 0 && <button className="button secondary" type="button" onClick={() => navigate(step - 1)}>Kembali</button>}
        <button className="button primary" type="button" disabled={!canAdvance} onClick={(event) => step < 2 ? navigate(step + 1) : continueEntry(event)}>{step < 2 ? "Selanjutnya" : "Lanjut ke input pakaian"}</button>
      </div>
    </section>;
  }
  return (
    <section className="clothing-rules" lang="id" aria-labelledby={id}>
      <p className="clothing-rules__label">Panduan pendataan</p>
      <h2 id={id}>Panduan Sebelum Pendataan</h2>
      <p>Baca kedua bagian, lalu gulir ke bawah untuk melanjutkan.</p>
      <section>
        <header><small>Bagian 1 dari 2</small><h3>Ketentuan Pakaian Santri</h3></header>
        <ol>
          <li>Setiap santri harus berpakaian sopan dan sesuai dengan syariat Islam dengan ketentuan sebagai berikut :
            <ol type="a">{ketentuanBusana.map(text => <li key={text}>{italicize(text)}</li>)}</ol>
          </li>
          {remainingRules}
        </ol>
      </section>
      <section>
        <header><small>Bagian 2 dari 2</small><h3>Ketentuan Barang Berharga</h3></header>
        <ol>{ketentuanBarang.map(text => <li key={text}>{italicize(text)}</li>)}</ol>
      </section>
      {nameTagReminder}
      <button type="button" className="button primary" onClick={continueEntry}>Lanjut ke input pakaian</button>
    </section>
  );
}