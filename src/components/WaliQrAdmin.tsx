import { useState } from "react";
import { QrBadge } from "./QrBadge";

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;

// Hanya admin. QR wali acak, hanya tampil sekali setelah diterbitkan: server menyimpan hash-nya saja.
// Terbitkan ulang = memutar QR (QR lama dan sesi pindai wali untuk santri ini tidak berlaku lagi).
export function WaliQrAdmin({ api, student, roomName }: {
  api: Api;
  student: { id: string; kode: string; nama: string; kelas: string };
  roomName: string;
}) {
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const run = async (method: "POST" | "DELETE") => {
    if (method === "DELETE" && !window.confirm(`Cabut QR wali untuk ${student.nama}?`)) return;
    if (method === "POST" && qr === "" && !window.confirm(`Terbitkan QR wali untuk ${student.nama}? QR wali sebelumnya (jika ada) tidak berlaku lagi.`)) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await api<{ qr?: string } | null>("/api/admin/wali-qr", { method, body: JSON.stringify({ santri_id: student.id }) });
      if (method === "POST") {
        setQr(result?.qr ?? "");
        setMessage("QR wali diterbitkan. Cetak sekarang: QR ini tidak dapat ditampilkan lagi setelah halaman ditutup.");
      } else {
        setQr("");
        setMessage("QR wali dicabut.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "QR wali belum dapat diproses.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="QR Wali Santri" className="space-y-3">
      <h3 className="text-[16px] font-bold">QR Wali Santri</h3>
      <p className="text-xs text-muted">QR wali baru dapat dipindai akun wali. Kartu lama T-#### tetap berlaku sampai QR wali diterbitkan ulang atau dicabut. QR identitas santri lain tidak diterima.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button primary" disabled={busy} onClick={() => void run("POST")}>
          {qr ? "Terbitkan ulang" : "Terbitkan QR wali"}
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => void run("DELETE")}>Cabut QR wali</button>
      </div>
      {message && <p role="status" className="text-sm">{message}</p>}
      {qr && <QrBadge value={qr} kode={student.kode} nama={student.nama} kelas={student.kelas || "—"} kamar={roomName} />}
    </section>
  );
}
