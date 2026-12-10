import { useId } from "react";
import "./ClothingRules.css";

export function ClothingRules() {
  const headingId = useId();

  return (
    <section className="clothing-rules" aria-labelledby={headingId} lang="id">
      <p className="clothing-rules__eyebrow">Panduan sebelum mengisi</p>
      <h2 id={headingId}>Aturan Pakaian dan Barang Bawaan</h2>
      <p className="clothing-rules__prompt"><span aria-hidden="true">↓</span> Gulir ke bawah untuk melanjutkan pengisian data.</p>

      <ul className="clothing-rules__list">
        <li>
          <strong>Pakaian</strong> Kenakan pakaian yang sopan, longgar, dan tidak menerawang.
        </li>
        <li>
          <strong>Jilbab</strong> Gunakan jilbab yang menutup siku.
        </li>
        <li>
          <strong>Kaos kaki</strong> Gunakan kaos kaki polos yang menutup betis.
        </li>
        <li>
          <strong>Jumlah dan peminjaman</strong> Bawa pakaian sesuai jumlah yang
          ditentukan. Jangan meminjam tanpa izin.
        </li>
        <li>
          <strong>Barang bawaan</strong> Bawa barang sederhana. Jangan membawa
          barang berharga atau berbahaya.
        </li>
        <li>
          <strong>Buku</strong> Buku ilmiah dari rumah memerlukan izin dan stempel.
        </li>
      </ul>

    </section>
  );
}
