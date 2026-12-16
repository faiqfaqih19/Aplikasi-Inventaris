import { NameTagGuide } from "./NameTagGuide";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatCategoryLimit } from "../lib/category-limit";
import { ClothingRules } from "./ClothingRules";
import { countActiveClothing, creationCategories } from "./clothing-capacity";
import { Camera, QrCode } from "lucide-react";
import { CardPhotoCapture } from "./CardPhotoCapture";
import { compressPhotoToWebp, formatBytes, type CompressedPhoto } from "../lib/image";
import { VerificationPanel } from "./PhaseThreeViews";
import { WaliQrAdmin } from "./WaliQrAdmin";
import { QrBadge } from "./QrBadge";

export type PhotoItem = {
  id: string;
  pakaian_id: string;
  mime_type: string;
  size_bytes: number;
  checksum: string | null;
  status_upload: "pending" | "ready" | "failed";
  sync_status: "pending" | "synced" | "failed";
  created_at: string;
};

export type ClothingItem = {
  id: string;
  santri_id: string;
  kategori_id: string;
  warna: string | null;
  warna_ai?: string | null;
  warna_ai_status?: string | null;
  motif: string | null;
  ciri_khusus: string | null;
  status: "aktif" | "diarsipkan";
  name_tag_terpasang?: boolean;
  alasan_arsip?: string | null;
  created_at: string;
  updated_at: string;
  foto_pakaian: PhotoItem[];
};

type StudentSummary = {
  id: string;
  kode: string;
  nama: string;
  kelas: string;
  kamar_id: string;
  status_pendataan: string;
};

type CategorySummary = {
  id: string;
  nama: string;
  aktif: boolean;
  batas_jumlah?: number | null;
};

export function isStalePendingPhoto(foto: PhotoItem, now = Date.now()): boolean {
  return foto.status_upload === "pending" && now - Date.parse(foto.created_at) > 10 * 60 * 1000;
}

// Pakaian aktif tanpa foto (foto gagal tidak dihitung sebagai foto).
// Pending yang sudah lama dianggap unggahan terputus (selaras dengan worker, 10 menit).
export function needsPhoto(item: ClothingItem, now = Date.now()): boolean {
  return item.status === "aktif" && !(item.foto_pakaian ?? []).some((foto) =>
    foto.status_upload === "ready" ||
    (foto.status_upload === "pending" && !isStalePendingPhoto(foto, now)),
  );
}

const statusLabel: Record<string, string> = {
  belum_dimulai: "Belum dimulai",
  diproses: "Diproses",
  menunggu_verifikasi: "Menunggu verifikasi",
  perlu_perbaikan: "Perlu perbaikan",
  terverifikasi: "Terverifikasi",
};

function PrivatePhoto({
  foto,
  token,
  alt,
  stale,
}: {
  foto: PhotoItem | undefined;
  token: string | undefined;
  alt: string;
  stale: boolean;
}) {
  const [src, setSrc] = useState<string>("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!foto || foto.status_upload !== "ready" || !token) {
      setSrc("");
      return;
    }
    let active = true;
    let objectUrl = "";
    setFailed(false);

    fetch(`/api/foto/${foto.id}/file`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (!res.ok) throw new Error("Gagal memuat foto.");
        return res.blob();
      })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [foto?.id, foto?.status_upload, token]);

  if (!foto) {
    return <div className="photo-placeholder">Belum ada foto</div>;
  }
  if (foto.status_upload === "pending") {
    return <div className="photo-placeholder pending">{stale ? "Unggahan terputus. Ambil foto ulang." : "Menunggu unggah…"}</div>;
  }
  if (foto.status_upload === "failed" || failed) {
    return <div className="photo-placeholder failed">Foto gagal dimuat</div>;
  }
  if (!src) {
    return <div className="photo-placeholder">Memuat foto…</div>;
  }
  return <img className="clothing-photo" src={src} alt={alt} loading="lazy" />;
}

export function StudentGallery({
  student,
  roomName,
  categories,
  canRecord,
  canVerify,
  canIssueWaliQr = false,
  token,
  api,
  onBack,
  onStudentUpdated,
  onQuickPhoto,
  refreshTick,
}: {
  student: StudentSummary;
  roomName: string;
  categories: CategorySummary[];
  canRecord: boolean;
  canVerify: boolean;
  canIssueWaliQr?: boolean;
  token: string | undefined;
  api: <T>(path: string, options?: RequestInit) => Promise<T>;
  onBack: () => void;
  onStudentUpdated: () => Promise<void>;
  onQuickPhoto?: () => void;
  refreshTick?: number;
}) {
  const [inventory, setInventory] = useState<{ studentId: string; items: ClothingItem[] } | null>(null);
  const currentInventory = inventory?.studentId === student.id ? inventory : null;
  const items = currentInventory?.items ?? [];
  const listRequest = useRef(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingPhotoId, setDeletingPhotoId] = useState("");
  const [deletingItemId, setDeletingItemId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterStatus, setFilterStatus] = useState<"aktif" | "diarsipkan" | "semua">("aktif");

  const [modal, setModal] = useState<{ studentId: string; step: "rules" | "form" } | null>(null);
  const [editingItem, setEditingItem] = useState<ClothingItem | null>(null);
  const [kategoriId, setKategoriId] = useState("");
  const [warna, setWarna] = useState("");
  const [motif, setMotif] = useState("");
  const [ciriKhusus, setCiriKhusus] = useState("");
  const [status, setStatus] = useState<"aktif" | "diarsipkan">("aktif");
  const [compressed, setCompressed] = useState<CompressedPhoto | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [captureId, setCaptureId] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ClothingItem | null>(null);
  const [archiveReason, setArchiveReason] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState("");
  const modalRef = useRef<HTMLElement>(null);
  const categoryRef = useRef<HTMLSelectElement>(null);
  const modalOpen = modal?.studentId === student.id;
  const showRules = modalOpen && modal.step === "rules";

  // Drop the previous session before rendering a different student's gallery.
  if (modal && !modalOpen) {
    setModal(null);
    setCompressed(null);
  }

  useLayoutEffect(() => {
    const dialog = modalRef.current;
    if (!dialog) return;
    dialog.scrollTop = 0;
    (showRules ? dialog : categoryRef.current)?.focus({ preventScroll: true });
  }, [modalOpen, showRules]);

  const activeCategories = useMemo(
    () => categories.filter((c) => c.aktif),
    [categories],
  );
  const available = creationCategories(categories, currentInventory ? countActiveClothing(items) : null);
  const formCategories = editingItem ? activeCategories : available;
  const formCategoryId = editingItem || available.some(c => c.id === kategoriId) ? kategoriId : "";
  const categoryName = useCallback(
    (id: string) => categories.find((c) => c.id === id)?.nama || "Kategori",
    [categories],
  );

  const loadItems = useCallback(async () => {
    const request = ++listRequest.current;
    setLoading(true);
    setError("");
    try {
      const data = await api<ClothingItem[]>(`/api/pakaian?santri_id=${encodeURIComponent(student.id)}`);
      if (request === listRequest.current) setInventory({ studentId: student.id, items: data });
    } catch (e) {
      if (request === listRequest.current) setError(e instanceof Error ? e.message : "Daftar pakaian belum dapat dimuat.");
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }, [api, student.id]);

  useEffect(() => {
    setInventory(current => current?.studentId === student.id ? current : null);
    void loadItems();
    return () => { listRequest.current += 1; };
  }, [loadItems, refreshTick, student.id]);

  // Polling ringan: hanya saat ada foto masih pending, berhenti otomatis saat semua ready/failed.
  // ponytail: interval tetap 5 detik tanpa backoff; cukup untuk satu kamar, bukan untuk banyak pengguna.
  const hasPending = items.some((item) =>
    item.foto_pakaian?.some((f) => f.status_upload === "pending"),
  );
  useEffect(() => {
    if (!hasPending) return;
    const id = window.setInterval(() => {
      const request = listRequest.current;
      void api<ClothingItem[]>(`/api/pakaian?santri_id=${encodeURIComponent(student.id)}`)
        .then(data => { if (request === listRequest.current) setInventory({ studentId: student.id, items: data }); })
        .catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(id);
  }, [hasPending, api, student.id]);

  useEffect(() => {
    return () => {
      if (compressed?.previewUrl) URL.revokeObjectURL(compressed.previewUrl);
    };
  }, [compressed]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (filterStatus !== "semua" && item.status !== filterStatus) return false;
      if (filterCategory && item.kategori_id !== filterCategory) return false;
      return true;
    });
  }, [items, filterCategory, filterStatus]);

  const openCreate = () => {
    setEditingItem(null);
    setKategoriId("");
    setWarna("");
    setMotif("");
    setCiriKhusus("");
    setStatus("aktif");
    setCompressed(null);
    setError("");
    setModal({ studentId: student.id, step: "rules" });
  };

  const continueCreate = () => {
    setKategoriId(available[0]?.id ?? "");
    setModal((current) => current?.studentId === student.id && current.step === "rules"
      ? { studentId: student.id, step: "form" }
      : current);
  };

  const openEdit = (item: ClothingItem) => {
    setEditingItem(item);
    setKategoriId(item.kategori_id);
    setWarna(item.warna || "");
    setMotif(item.motif || "");
    setCiriKhusus(item.ciri_khusus || "");
    setStatus(item.status);
    setCompressed(null);
    setError("");
    setModal({ studentId: student.id, step: "form" });
  };

  const closeModal = () => {
    if (compressed?.previewUrl) URL.revokeObjectURL(compressed.previewUrl);
    setCompressed(null);
    setModal(null);
  };

  const onSelectPhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    setCompressing(true);
    try {
      if (compressed?.previewUrl) URL.revokeObjectURL(compressed.previewUrl);
      const result = await compressPhotoToWebp(file);
      setCompressed(result);
    } catch (e) {
      setCompressed(null);
      setError(e instanceof Error ? e.message : "Foto tidak dapat diproses.");
    } finally {
      setCompressing(false);
      event.target.value = "";
    }
  };

  const uploadPhotoForClothing = async (pakaianId: string, photo: CompressedPhoto) => {
    if (!token) throw new Error("Sesi berakhir. Silakan masuk kembali.");
    const init = await api<{ id: string; upload_url: string }>("/api/uploads/init", {
      method: "POST",
      body: JSON.stringify({
        pakaian_id: pakaianId,
        mime_type: photo.mimeType,
        size_bytes: photo.sizeBytes,
        checksum: photo.checksum,
      }),
    });

    const putRes = await fetch(init.upload_url, {
      method: "PUT",
      headers: {
        "Content-Type": photo.mimeType,
        Authorization: `Bearer ${token}`,
      },
      body: photo.blob,
    });
    if (!putRes.ok) {
      const body = (await putRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || "Gagal mengunggah foto ke penyimpanan.");
    }

    await api(`/api/uploads/${init.id}/complete`, {
      method: "POST",
      body: JSON.stringify({ checksum: photo.checksum }),
    });
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!formCategoryId) {
      setError("Pilih kategori pakaian terlebih dahulu.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      let saved: ClothingItem;
      if (editingItem) {
        saved = await api<ClothingItem>(`/api/pakaian/${editingItem.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            kategori_id: kategoriId,
            warna: warna || null,
            motif: motif || null,
            ciri_khusus: ciriKhusus || null,
            // Status hanya dikirim bila berubah: kartu arsip lama tetap bisa disimpan tanpa alasan baru.
            ...(status !== editingItem.status ? { status } : {}),
          }),
        });
      } else {
        saved = await api<ClothingItem>("/api/pakaian", {
          method: "POST",
          body: JSON.stringify({
            santri_id: student.id,
            kategori_id: kategoriId,
            warna: warna || null,
            motif: motif || null,
            ciri_khusus: ciriKhusus || null,
          }),
        });
      }

      if (compressed) {
        await uploadPhotoForClothing(saved.id, compressed);
      }

      closeModal();
      setNotice(
        compressed
          ? "Data pakaian dan foto berhasil disimpan."
          : "Data pakaian berhasil disimpan.",
      );
      await Promise.all([loadItems(), onStudentUpdated()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Data pakaian gagal disimpan.");
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (item: ClothingItem) => {
    if (item.status === "aktif") {
      setArchiveReason("");
      setArchiveError("");
      setArchiveTarget(item);
      return;
    }
    setError("");
    setNotice("");
    try {
      await api(`/api/pakaian/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "aktif" }),
      });
      setNotice("Pakaian diaktifkan kembali.");
      await Promise.all([loadItems(), onStudentUpdated()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Status pakaian gagal diubah.");
    }
  };

  const confirmArchive = async () => {
    if (!archiveTarget || archiving) return;
    const reason = archiveReason.trim();
    if (reason.length < 3) {
      setArchiveError("Tulis alasan pengarsipan, minimal 3 karakter.");
      return;
    }
    setArchiving(true);
    setArchiveError("");
    try {
      await api(`/api/pakaian/${archiveTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "diarsipkan", alasan_arsip: reason }),
      });
      setArchiveTarget(null);
      setNotice("Pakaian diarsipkan. Alasan tercatat di audit.");
      await Promise.all([loadItems(), onStudentUpdated()]);
    } catch (e) {
      setArchiveError(e instanceof Error ? e.message : "Pakaian gagal diarsipkan.");
    } finally {
      setArchiving(false);
    }
  };

  const now = Date.now();
  const pendingPhotos = items.filter((item) => needsPhoto(item, now));
  // Dialog tetap terbuka selama kartunya aktif, walau unggahan sudah pending/ready di daftar.
  const captureItem = captureId ? items.find((item) => item.id === captureId && item.status === "aktif") ?? null : null;
  const captureIndex = captureItem ? Math.max(0, pendingPhotos.findIndex((item) => item.id === captureItem.id)) : 0;
  const captureRef = useRef<string | null>(null);
  captureRef.current = captureId;

  const afterCardPhoto = async (savedId: string, warning?: string) => {
    // Refresh ini membatalkan polling/muat ulang yang masih berjalan agar tidak menimpa hasilnya.
    const request = ++listRequest.current;
    let fresh: ClothingItem[] = items;
    let refreshed = false;
    try {
      const data = await api<ClothingItem[]>(`/api/pakaian?santri_id=${encodeURIComponent(student.id)}`);
      if (request === listRequest.current) { fresh = data; refreshed = true; setInventory({ studentId: student.id, items: data }); }
    } catch {
      if (request === listRequest.current) setError("Foto tersimpan, tetapi daftar pakaian belum dapat dimuat ulang.");
    } finally {
      // Refresh ini membatalkan loadItems yang masih berjalan, jadi hanya kita yang bisa mematikan "memuat".
      if (request === listRequest.current) setLoading(false);
    }
    const next = fresh.find((item) => item.id !== savedId && needsPhoto(item));
    // Jangan menimpa pilihan pengguna bila dialog sudah berganti atau ditutup selama refresh.
    if (captureRef.current === savedId) setCaptureId(refreshed ? next?.id ?? null : null);
    setNotice(
      warning ??
        (next
          ? "Foto tersimpan. Lanjut ke pakaian berikutnya."
          : "Semua pakaian aktif sudah difoto. Santri ini siap diajukan untuk verifikasi."),
    );
    void onStudentUpdated();
  };

  const deleteItem = async (item: ClothingItem) => {
    const photoCount = item.foto_pakaian?.length ?? 0;
    const suffix = photoCount ? ` Semua foto (${photoCount}) ikut terhapus.` : "";
    if (!window.confirm(`Hapus pakaian ini secara permanen?${suffix} Tindakan ini tidak bisa dibatalkan.`)) return;
    setDeletingItemId(item.id);
    setError("");
    setNotice("");
    try {
      await api(`/api/pakaian/${item.id}`, { method: "DELETE" });
      setNotice("Pakaian berhasil dihapus.");
      await Promise.all([loadItems(), onStudentUpdated()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Pakaian gagal dihapus.");
    } finally {
      setDeletingItemId("");
    }
  };

  const deletePhoto = async (photo: PhotoItem) => {
    if (!window.confirm("Hapus foto pakaian ini secara permanen?")) return;
    setDeletingPhotoId(photo.id);
    setError("");
    setNotice("");
    try {
      await api(`/api/foto/${photo.id}`, { method: "DELETE" });
      setNotice("Foto pakaian berhasil dihapus.");
      await Promise.all([loadItems(), onStudentUpdated()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Foto pakaian gagal dihapus.");
    } finally {
      setDeletingPhotoId("");
    }
  };

  const readyPhotosCount = items.filter((item) =>
    item.foto_pakaian?.some((f) => f.status_upload === "ready"),
  ).length;

  return (
    <div className="gallery-view [&_button]:min-h-[44px] [&_.text-xs]:text-[12px]">
      <div className="gallery-top-bar max-md:[&>button]:w-full">
        <button type="button" className="button secondary min-h-[44px] min-w-[44px]" onClick={onBack}>
          ← <span>Kembali</span>
        </button>
        <div className="flex flex-wrap items-center gap-2 max-md:w-full max-md:[&>button]:grow">
          <button
            type="button"
            className="button secondary min-h-[44px] inline-flex items-center gap-1.5"
            aria-expanded={showQr}
            onClick={() => setShowQr((prev) => !prev)}
          >
            <QrCode size={15} />
            <span>QR Identitas</span>
          </button>
          {canRecord && onQuickPhoto && (
            <button type="button" className="button primary min-h-[44px] min-w-[44px]" onClick={onQuickPhoto}>
              ＋ <span>Input Foto Pakaian</span>
            </button>
          )}
          {canRecord && (
            <button type="button" className={onQuickPhoto ? "button secondary min-h-[44px]" : "button primary min-h-[44px]"} onClick={openCreate}>
              ＋ <span>Tambah pakaian</span>
            </button>
          )}
        </div>
      </div>

      <section className="panel student-banner">
        <div className="table-person min-w-0! break-words">
          <span className="student-avatar large shrink-0">{student.nama.charAt(0)}</span>
          <div className="min-w-0">
            <h2 className="break-words">{student.nama}</h2>
            <p className="student-meta">
              <strong>{student.kode}</strong> · Kelas {student.kelas || "—"} · {roomName}
            </p>
          </div>
        </div>
        <div className="banner-stats">
          <div>
            <small>STATUS PENDATAAN</small>
            <span className={`status status-${student.status_pendataan}`}>
              {statusLabel[student.status_pendataan] || student.status_pendataan}
            </span>
          </div>
          <div>
            <small>PAKAIAN / FOTO SIAP</small>
            <strong>
              {items.filter((i) => i.status === "aktif").length} item · {readyPhotosCount} foto
            </strong>
          </div>
        </div>
      </section>

      {showQr && (
        <section aria-label="QR Identitas Santri">
          <QrBadge
            value={`${window.location.origin}/?santri=${student.id}`}
            kode={student.kode}
            nama={student.nama}
            kelas={student.kelas || "—"}
            kamar={roomName}
          />
        </section>
      )}

      {canIssueWaliQr && <WaliQrAdmin api={api} student={student} roomName={roomName} />}

      {canRecord && !loading && pendingPhotos.length > 0 && (
        <section className="panel photo-queue-banner" aria-label="Pakaian belum difoto">
          <div className="min-w-0">
            <h3>{pendingPhotos.length} pakaian belum difoto</h3>
            <p className="text-[12px]">Ketuk <strong>Foto</strong> pada kartu, atau mulai dari pakaian pertama. Aplikasi akan lanjut ke pakaian berikutnya otomatis.</p>
          </div>
          <button type="button" className="button primary min-h-[44px] min-w-[44px] inline-flex items-center gap-2" onClick={() => setCaptureId(pendingPhotos[0].id)}>
            <Camera size={16} aria-hidden="true" /> <span>Mulai foto</span>
          </button>
        </section>
      )}

      <VerificationPanel
        unphotographed={currentInventory && !loading && !error ? pendingPhotos.length : null}
        studentId={student.id}
        statusPendataan={student.status_pendataan}
        canRecord={canRecord}
        canVerify={canVerify}
        api={api}
        onUpdated={onStudentUpdated}
      />

      {error && !modalOpen && (
        <div className="alert error" role="alert">
          <span>{error}</span>
          <button type="button" className="min-h-[44px]" onClick={() => void loadItems()}>
            Coba lagi
          </button>
        </div>
      )}
      {notice && (
        <div className="alert success" role="status">
          {notice}
        </div>
      )}

      <div className="toolbar [&>select]:min-h-[44px] [&>select]:min-w-0">
        <select
          aria-label="Filter kategori pakaian"
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
        >
          <option value="">Semua kategori</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nama}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter status pakaian"
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
        >
          <option value="aktif">Aktif</option>
          <option value="diarsipkan">Diarsipkan</option>
          <option value="semua">Semua status</option>
        </select>
      </div>

      {loading ? (
        <div className="loading-line">
          <span className="spinner tiny" /> Memuat galeri pakaian…
        </div>
      ) : filteredItems.length === 0 ? (
        <section className="panel">
          <div className="empty-state">
            <h3>Belum Ada Data Pakaian</h3>
            <p>
              {canRecord
                ? "Tambahkan data pakaian dan ambil foto langsung dari HP atau galeri."
                : "Santri ini belum memiliki catatan pakaian."}
            </p>
            {canRecord && (onQuickPhoto ? (
              <button type="button" className="button primary min-h-[44px] min-w-[44px]" onClick={onQuickPhoto}>
                ＋ Input Foto Pakaian
              </button>
            ) : (
              <button type="button" className="button primary min-h-[44px] min-w-[44px]" onClick={openCreate}>
                ＋ Tambah pakaian pertama
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="clothing-grid max-md:grid-cols-1!">
          {filteredItems.map((item) => {
            const latestPhoto =
              item.foto_pakaian?.find((f) => f.status_upload === "ready") ||
              item.foto_pakaian?.[0];
            const stale = latestPhoto ? isStalePendingPhoto(latestPhoto, now) : false;
            return (
              <article
                key={item.id}
                className={`panel clothing-card ${item.status === "diarsipkan" ? "archived" : ""}`}
              >
                <div className="clothing-media">
                  <PrivatePhoto
                    foto={latestPhoto}
                    stale={stale}
                    token={token}
                    alt={`${categoryName(item.kategori_id)} - ${student.nama}`}
                  />
                  <span className="category-badge max-w-[calc(100%-20px)] break-words">{categoryName(item.kategori_id)}</span>
                </div>
                <div className="clothing-body">
                  <div className="clothing-details break-words [&>div]:min-w-0">
                    <div>
                      <small>Warna</small>
                      <strong>{item.warna || item.warna_ai || "—"}</strong>
                    </div>
                    <div>
                      <small>Motif</small>
                      <strong>{item.motif || "—"}</strong>
                    </div>
                  </div>
                  {item.status === "diarsipkan" && item.alasan_arsip && (
                    <p className="clothing-note break-words [&>small]:text-[12px]"><small>Alasan arsip:</small> {item.alasan_arsip}</p>
                  )}
                  {item.name_tag_terpasang && (
                    <p className="clothing-note break-words [&_small]:text-[12px]"><small><i lang="en">Name tag</i>:</small> terpasang</p>
                  )}
                  {item.ciri_khusus && (
                    <p className="clothing-note break-words [&>small]:text-[12px]">
                      <small>Ciri khusus:</small> {item.ciri_khusus}
                    </p>
                  )}
                  <div className="clothing-foot flex-wrap">
                    <span className="photo-meta">
                      {latestPhoto
                        ? `${formatBytes(latestPhoto.size_bytes)} · ${
                            latestPhoto.status_upload === "ready"
                              ? "Siap"
                              : latestPhoto.status_upload === "pending"
                                ? stale ? "Unggahan terputus" : "Tertunda"
                                : "Gagal"
                          }`
                        : "Tanpa foto"}
                    </span>
                    {canRecord && (
                      <div className="clothing-actions flex-wrap max-md:w-full max-md:[&>button]:grow">
                        {needsPhoto(item, now) && (
                          <button type="button" className="button primary min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5" onClick={() => setCaptureId(item.id)}>
                            <Camera size={15} aria-hidden="true" /> <span>Foto</span>
                          </button>
                        )}
                        {canRecord && (
                          <>
                            <button
                              type="button"
                              className="text-button min-h-[44px] min-w-[44px]"
                              onClick={() => openEdit(item)}
                            >
                              Ubah
                            </button>
                            <button
                              type="button"
                              className="text-button min-h-[44px] min-w-[44px]"
                              onClick={() => void toggleArchive(item)}
                            >
                              {item.status === "aktif" ? "Arsipkan" : "Aktifkan"}
                            </button>
                            <button
                              type="button"
                              className="text-button danger-text min-h-[44px] min-w-[44px]"
                              disabled={Boolean(deletingItemId) || Boolean(deletingPhotoId)}
                              onClick={() => void deleteItem(item)}
                            >
                              {deletingItemId === item.id ? "Menghapus…" : "Hapus"}
                            </button>
                          </>
                        )}
                        {latestPhoto && (
                          <button
                            type="button"
                            className="text-button danger-text min-h-[44px] min-w-[44px]"
                            disabled={Boolean(deletingPhotoId)}
                            onClick={() => void deletePhoto(latestPhoto)}
                          >
                            {deletingPhotoId === latestPhoto.id ? "Menghapus…" : "Hapus Foto"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {captureItem && (
        <CardPhotoCapture
          key={captureItem.id}
          student={student}
          target={{
            id: captureItem.id,
            kategori: categoryName(captureItem.kategori_id),
            warna: captureItem.warna || captureItem.warna_ai || null,
            motif: captureItem.motif,
            ciri_khusus: captureItem.ciri_khusus,
            name_tag_terpasang: Boolean(captureItem.name_tag_terpasang),
          }}
          position={{ index: captureIndex + 1, total: Math.max(pendingPhotos.length, captureIndex + 1) }}
          token={token}
          api={api}
          onSaved={afterCardPhoto}
          onClose={() => setCaptureId(null)}
        />
      )}

      {archiveTarget && (
        <div className="modal-backdrop" role="presentation" onClick={() => { if (!archiving) setArchiveTarget(null); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-label="Arsipkan pakaian" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head gap-3 break-words">
              <div className="min-w-0">
                <h2>Arsipkan {categoryName(archiveTarget.kategori_id)}</h2>
                <p>Pakaian tidak dibawa santri atau tidak dipakai lagi. Alasan wajib diisi dan tercatat di audit.</p>
              </div>
            </div>
            <div className="modal-body">
              {archiveError && <div className="alert error" role="alert">{archiveError}</div>}
              <label>
                Alasan pengarsipan
                <textarea
                  className="modal-textarea min-h-[44px]"
                  rows={3}
                  maxLength={200}
                  autoFocus
                  value={archiveReason}
                  placeholder="Contoh: Tidak dibawa santri saat pendataan"
                  onChange={(e) => setArchiveReason(e.target.value)}
                />
              </label>
            </div>
            <div className="modal-actions flex-wrap [&_button]:min-h-[44px]">
              <button type="button" className="button secondary min-h-[44px] min-w-[44px]" disabled={archiving} onClick={() => setArchiveTarget(null)}>Batal</button>
              <button type="button" className="button danger min-h-[44px] min-w-[44px]" disabled={archiving} onClick={() => void confirmArchive()}>
                {archiving ? "Mengarsipkan…" : "Arsipkan"}
              </button>
            </div>
          </section>
        </div>
      )}

      {modalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={closeModal}>
          <section
            className="modal [&_input:not([type=checkbox])]:min-h-[44px] [&_select]:min-h-[44px]"
            role="dialog"
            ref={modalRef}
            tabIndex={-1}
            aria-modal="true"
            aria-label={editingItem ? "Ubah pakaian" : "Tambah pakaian"}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head gap-3 break-words">
              <div className="min-w-0">
                <h2>{editingItem ? "Ubah Data Pakaian" : "Tambah Pakaian Baru"}</h2>
                <p>
                  Santri: <strong>{student.nama}</strong> ({student.kode} · {roomName})
                </p>
              </div>
              <button
                type="button"
                className="icon-button min-h-[44px] min-w-[44px] shrink-0"
                aria-label="Tutup"
                onClick={closeModal}
              >
                ×
              </button>
            </div>
            {showRules ? <div className="[&_button]:min-h-[44px]"><ClothingRules onContinue={continueCreate} categories={categories} reminderKey={`staff:${student.id}`} /></div> : <form onSubmit={handleSave}>
              <div className="modal-body">
                {error && <div className="alert error">{error}</div>}
                {!editingItem && !currentInventory && loading && <p role="status">Memeriksa ketersediaan kategori…</p>}
                <label>
                  Kategori pakaian
                  <select
                    ref={categoryRef}
                    value={formCategoryId}
                    onChange={(e) => setKategoriId(e.target.value)}
                    required
                  >
                    <option value="">{formCategories.length ? "Pilih kategori" : "Tidak ada kategori tersedia"}</option>
                    {formCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nama}{c.batas_jumlah !== undefined ? ` (${formatCategoryLimit(c.nama, c.batas_jumlah)})` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <NameTagGuide nama={formCategories.find((c) => c.id === formCategoryId)?.nama} />
                <label>
                  Warna
                  <input
                    type="text"
                    placeholder="Contoh: Biru dongker"
                    value={warna}
                    maxLength={80}
                    onChange={(e) => setWarna(e.target.value)}
                  />
                </label>
                <label>
                  Motif
                  <input
                    type="text"
                    placeholder="Contoh: Polos, kotak-kotak, garis"
                    value={motif}
                    maxLength={120}
                    onChange={(e) => setMotif(e.target.value)}
                  />
                </label>
                <label>
                  Ciri khusus
                  <input
                    type="text"
                    placeholder="Contoh: Bordir nama di kerah, kancing putih"
                    value={ciriKhusus}
                    maxLength={240}
                    onChange={(e) => setCiriKhusus(e.target.value)}
                  />
                </label>
                <div className="photo-picker">
                  <label className="photo-input-label">
                    Foto pakaian (kompres otomatis ke WebP ≤ 1 MB)
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => void onSelectPhoto(e)}
                    />
                  </label>
                  {compressing && (
                    <p className="hint-text">Mengompresi foto di perangkat…</p>
                  )}
                  {compressed && (
                    <div className="photo-preview-box">
                      <img src={compressed.previewUrl} alt="Pratinjau foto pakaian" />
                      <div className="photo-preview-info">
                        <strong>Siap diunggah</strong>
                        <span>
                          {formatBytes(compressed.sizeBytes)} · WebP · {compressed.width}×
                          {compressed.height} px
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div className="modal-actions flex-wrap [&_button]:min-h-[44px]">
                <button
                  type="button"
                  className="button secondary min-h-[44px] min-w-[44px]"
                  onClick={closeModal}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="button primary min-h-[44px] min-w-[44px]"
                  disabled={saving || compressing || !formCategoryId}
                >
                  {saving ? "Menyimpan…" : "Simpan pakaian"}
                </button>
              </div>
            </form>}
          </section>
        </div>
      )}
    </div>
  );
}