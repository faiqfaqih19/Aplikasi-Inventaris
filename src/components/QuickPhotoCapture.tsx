import { NameTagGuide } from "./NameTagGuide";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  FolderOpen,
  Images,
  Loader2,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { compressPhotoToWebp, type CompressedPhoto } from "../lib/image";
import { formatCategoryLimit } from "../lib/category-limit";
import { StudentCodeScanner } from "./StudentCodeScanner";
import { ClothingRules } from "./ClothingRules";
import { ClothingMatchPanel } from "./ClothingMatchPanel";
import { countActiveClothing, creationCategories } from "./clothing-capacity";
import type { ClothingItem } from "./StudentGallery";

export type QuickCaptureStudent = {
  id: string;
  kode: string;
  nama: string;
  kelas: string;
  kamar_id: string;
};

export type QuickCaptureRoom = {
  id: string;
  kode: string;
  nama: string;
};

export type QuickCaptureCategory = {
  id: string;
  nama: string;
  aktif: boolean;
  batas_jumlah?: number | null;
};

export type QuickPhotoCaptureProps = {
  students: QuickCaptureStudent[];
  rooms: QuickCaptureRoom[];
  categories: QuickCaptureCategory[];
  token: string | undefined;
  api: <T>(path: string, options?: RequestInit) => Promise<T>;
  defaultStudentId?: string | null;
  onClose: () => void;
  onSaved: (studentId: string, openGallery?: boolean) => Promise<void> | void;
};

const QUICK_COLORS = ["Putih", "Hitam", "Biru", "Cokelat", "Hijau"] as const;

export function QuickPhotoCapture({
  students,
  rooms,
  categories,
  token,
  api,
  defaultStudentId,
  onClose,
  onSaved,
}: QuickPhotoCaptureProps) {
  const roomMap = useMemo(() => {
    const map = new Map<string, QuickCaptureRoom>();
    for (const room of rooms) {
      map.set(room.id, room);
    }
    return map;
  }, [rooms]);

  const getRoomName = useCallback(
    (kamarId: string) => roomMap.get(kamarId)?.nama || "Tanpa Kamar",
    [roomMap],
  );

  const pickerId = useId();
  const studentLabel = (s: QuickCaptureStudent) => `${s.nama} (${s.kode})`;
  const [roomFilter, setRoomFilter] = useState("");
  const [typedCode, setTypedCode] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [scanNotice, setScanNotice] = useState("");
  const scanButton = useRef<HTMLButtonElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [studentId, setStudentId] = useState<string | null>(() => {
    if (defaultStudentId && students.some((s) => s.id === defaultStudentId)) {
      return defaultStudentId;
    }
    return null;
  });
  const [showPhotoInput, setShowPhotoInput] = useState(false);
  const [kategoriId, setKategoriId] = useState("");
  const [warna, setWarna] = useState("");
  const [ciriKhusus, setCiriKhusus] = useState("");
  const [compressed, setCompressed] = useState<CompressedPhoto | null>(null);
  const [compressing, setCompressing] = useState(false);
  const photoRequest = useRef(0);
  const [saving, setSaving] = useState(false);
  const [saveStep, setSaveStep] = useState("");
  const [error, setError] = useState("");
  const [savedSuccess, setSavedSuccess] = useState<{
    studentId: string;
    studentName: string;
    studentCode: string;
    roomName: string;
    categoryName: string;
  } | null>(null);

  // Isi default saat data tiba, tanpa menimpa pilihan kosong yang disengaja.
  useEffect(() => {
    if (studentId === null && defaultStudentId && students.some((s) => s.id === defaultStudentId)) {
      setStudentId(defaultStudentId);
    }
  }, [defaultStudentId, students, studentId]);

  useEffect(() => () => { photoRequest.current += 1; }, []);

  // Bersihkan object URL pratinjau saat berubah atau unmount
  useEffect(() => {
    return () => {
      if (compressed?.previewUrl) {
        URL.revokeObjectURL(compressed.previewUrl);
      }
    };
  }, [compressed]);

  const roomStudents = useMemo(() => students.filter(s => !roomFilter || s.kamar_id === roomFilter), [students, roomFilter]);
  const query = searchQuery.trim().toLowerCase();
  const filteredStudents = roomStudents.filter(s => !query || s.nama.toLowerCase().includes(query) || s.kode.toLowerCase().includes(query));

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === studentId) || null,
    [students, studentId],
  );

  const [capacity, setCapacity] = useState<{ studentId: string; counts: ReadonlyMap<string, number> | null } | null>(null);
  const [capacityVersion, setCapacityVersion] = useState(0);
  const hasLimits = categories.some(c => c.aktif && c.batas_jumlah != null);
  const currentCapacity = capacity?.studentId === selectedStudent?.id ? capacity : null;
  const checkingCapacity = hasLimits && Boolean(token) && !currentCapacity;
  const available = creationCategories(categories, currentCapacity?.counts ?? null);
  const selectedCategory = available.find(c => c.id === kategoriId);

  useEffect(() => {
    if (!selectedStudent || !token || !hasLimits) return;
    const id = selectedStudent.id;
    let active = true;
    void api<ClothingItem[]>(`/api/pakaian?santri_id=${encodeURIComponent(id)}&status=aktif`).then(
      items => { if (active) setCapacity({ studentId: id, counts: countActiveClothing(items) }); },
      () => { if (active) setCapacity({ studentId: id, counts: null }); },
    );
    return () => { active = false; };
  }, [api, token, selectedStudent?.id, hasLimits, capacityVersion]);

  const markCreated = (id: string, categoryId: string) => {
    setCapacity(current => {
      if (current?.studentId !== id || !current.counts) return current;
      const counts = new Map(current.counts);
      counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
      return { studentId: id, counts };
    });
  };

  const clearPhoto = () => {
    photoRequest.current += 1;
    setCompressing(false);
    setCompressed(null);
  };

  const handleStudentChange = (nextStudentId: string) => {
    if (nextStudentId === studentId) return;
    setStudentId(nextStudentId);
    setCapacity(null);
    setShowPhotoInput(false);
    setKategoriId("");
    setWarna("");
    setCiriKhusus("");
    setError("");
    clearPhoto();
  };

  const matchCode = (text: string) => roomStudents.find(s => s.kode.toUpperCase() === text.trim().toUpperCase());
  const closeScanner = () => {
    setScanOpen(false);
    requestAnimationFrame(() => scanButton.current?.focus());
  };
  const scanned = (raw: string) => {
    const text = raw.trim();
    let match = matchCode(text);
    if (!match && text.length <= 2048) {
      // Kartu identitas aplikasi memakai URL lokal ?santri=<id>. Jangan membuka URL hasil pindai.
      try {
        const url = new URL(text);
        if (url.origin === window.location.origin && url.pathname === "/") {
          match = roomStudents.find(s => s.id === url.searchParams.get("santri"));
        }
      } catch { /* Bukan URL kartu identitas. */ }
    }
    setSearchQuery("");
    setTypedCode("");
    handleStudentChange(match?.id ?? "");
    setScanNotice(match ? "Kode terbaca. Periksa nama santri sebelum melanjutkan." : "Hasil pindai tidak cocok dengan santri pada filter ini. Periksa kamar atau ketik kode santri.");
    closeScanner();
  };

  const handleSelectPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    const request = ++photoRequest.current;
    setError("");
    setCompressing(true);
    try {
      const result = await compressPhotoToWebp(file);
      if (photoRequest.current === request) setCompressed(result);
      else URL.revokeObjectURL(result.previewUrl);
    } catch (e) {
      if (photoRequest.current !== request) return;
      setCompressed(null);
      setError(e instanceof Error ? e.message : "Foto gagal diproses.");
    } finally {
      if (photoRequest.current === request) setCompressing(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!showPhotoInput) return;
    setError("");

    if (!studentId || !selectedStudent) {
      setError("Pilih santri terlebih dahulu sebelum menyimpan.");
      return;
    }
    if (!selectedCategory) {
      setError("Pilih kategori pakaian terlebih dahulu.");
      return;
    }
    if (!compressed) {
      setError("Ambil foto dari kamera atau pilih dari galeri terlebih dahulu.");
      return;
    }
    if (!token) {
      setError("Sesi login berakhir. Silakan masuk kembali.");
      return;
    }

    setSaving(true);
    try {
      setSaveStep("Menyimpan data pakaian…");
      const savedClothing = await api<{ id: string }>("/api/pakaian", {
        method: "POST",
        body: JSON.stringify({
          santri_id: studentId,
          kategori_id: kategoriId,
          warna: warna.trim() || null,
          motif: null,
          ciri_khusus: ciriKhusus.trim() || null,
        }),
      });

      markCreated(studentId, kategoriId);
      setSaveStep("Menyiapkan unggahan foto…");
      const init = await api<{ id: string; upload_url?: string }>("/api/uploads/init", {
        method: "POST",
        body: JSON.stringify({
          pakaian_id: savedClothing.id,
          mime_type: compressed.mimeType,
          size_bytes: compressed.sizeBytes,
          checksum: compressed.checksum,
        }),
      });

      const fotoId = init.id;
      const uploadUrl = `/api/uploads/${fotoId}/file`;

      setSaveStep("Mengunggah foto…");
      const putRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": compressed.mimeType,
          Authorization: `Bearer ${token}`,
        },
        body: compressed.blob,
      });

      if (!putRes.ok) {
        const body = (await putRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || "Gagal mengunggah berkas foto ke penyimpanan.");
      }

      setSaveStep("Memverifikasi unggahan…");
      await api(`/api/uploads/${fotoId}/complete`, {
        method: "POST",
        body: JSON.stringify({ checksum: compressed.checksum }),
      });

      setSavedSuccess({
        studentId: selectedStudent.id,
        studentName: selectedStudent.nama,
        studentCode: selectedStudent.kode,
        roomName: getRoomName(selectedStudent.kamar_id),
        categoryName: selectedCategory.nama,
      });

      await onSaved(selectedStudent.id, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan pakaian dan foto.");
    } finally {
      setSaving(false);
      setSaveStep("");
    }
  };

  const handlePhotoAgainSameStudent = () => {
    clearPhoto();
    setWarna("");
    setCiriKhusus("");
    setError("");
    setSavedSuccess(null);
  };

  return (
    <section
      className="card border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] text-[color:var(--inv-lagoon)] max-w-xl w-full mx-auto"
      aria-label="Input cepat pakaian dan foto santri"
    >
      {scanOpen && <StudentCodeScanner onClose={closeScanner} onResult={scanned} />}
      {/* Header */}
      <div className="flex items-start justify-between gap-3 pb-4 border-b border-[color:var(--inv-mist)]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="icon-box w-11 h-11 bg-[color:var(--inv-lagoon)] text-white rounded-xl shrink-0">
            <Camera size={22} />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-[color:var(--inv-lagoon)] leading-tight">
              Tambah Foto Pakaian
            </h2>
            <p className="text-xs text-[#465565] mt-0.5">
              Pilih santri, baca panduan, lalu ambil atau pilih foto pakaian.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup form input cepat"
          className="w-10 h-10 rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] text-[#465565] hover:text-[color:var(--inv-lagoon)] hover:border-[color:var(--inv-lagoon)] flex items-center justify-center shrink-0 transition-colors"
        >
          <X size={18} />
        </button>
      </div>

      {savedSuccess ? (
        <div className="pt-5 space-y-4" role="status" aria-live="polite">
          <div className="rounded-xl border border-[color:var(--inv-sage)] bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] p-4 flex items-start gap-3">
            <CheckCircle2 size={22} className="text-[color:var(--inv-lagoon)] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[color:var(--inv-lagoon)]">
                Pakaian &amp; foto berhasil disimpan!
              </h3>
              <p className="text-xs text-[color:var(--inv-lagoon)]/80 mt-1">
                <strong>{savedSuccess.categoryName}</strong> untuk{" "}
                <strong>{savedSuccess.studentName}</strong> ({savedSuccess.studentCode} ·{" "}
                {savedSuccess.roomName}) sudah masuk ke galeri.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={handlePhotoAgainSameStudent}
              className="min-h-[48px] px-4 py-3 rounded-xl bg-[color:var(--inv-lagoon)] hover:bg-[#1f2a34] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <Camera size={18} />
              <span>Foto Lagi (Santri Sama)</span>
            </button>
            <button
              type="button"
              onClick={() => void onSaved(savedSuccess.studentId, true)}
              className="min-h-[48px] px-4 py-3 rounded-xl border border-[color:var(--inv-lagoon)] bg-[color:var(--inv-cream)] hover:bg-[color-mix(in_srgb,var(--inv-blush)_50%,var(--inv-cream))] text-[color:var(--inv-lagoon)] font-bold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <Images size={18} className="text-[color:var(--inv-lagoon)]" />
              <span>Lihat Galeri Santri</span>
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="pt-4 space-y-4">
          <fieldset disabled={saving} className="min-w-0 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs sm:text-sm text-red-700 flex items-start gap-2"
            >
              <AlertCircle size={17} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Langkah 1: Filter kamar + Cari + Pilih Santri */}
          <div className="student-picker space-y-2.5 rounded-xl bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] border border-[color:var(--inv-mist)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#465565]">
                1. Identitas Santri
              </span>
              <span className="text-[11px] font-medium text-[#465565]">
                {filteredStudents.length} santri tersedia
              </span>
            </div>

            <div>
              <label htmlFor={`${pickerId}-room`} className="block text-xs font-semibold mb-1">Filter kamar</label>
              <select id={`${pickerId}-room`} aria-label="Filter kamar santri" value={roomFilter}
                onChange={e => {
                  const room = e.target.value;
                  setRoomFilter(room);
                  setTypedCode("");
                  setScanNotice("");
                  setSearchQuery("");
                  if (room && selectedStudent?.kamar_id !== room) handleStudentChange("");
                }}
                className="w-full min-h-[42px] rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2 text-sm">
                <option value="">Semua kamar</option>
                {rooms.map(room => <option key={room.id} value={room.id}>{room.nama} ({room.kode})</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`${pickerId}-code`} className="block text-xs font-semibold mb-1">Kode santri</label>
              <div className="flex gap-2">
                <input id={`${pickerId}-code`} aria-label="Kode santri" aria-describedby={`${pickerId}-code-help`} autoComplete="off" autoCapitalize="characters"
                  maxLength={80} placeholder="Ketik kode santri" value={selectedStudent?.kode ?? typedCode}
                  onFocus={e => e.currentTarget.select()} onChange={e => {
                    const text = e.target.value;
                    const match = matchCode(text);
                    setTypedCode(text);
                    setScanNotice("");
                    setSearchQuery("");
                    handleStudentChange(match?.id ?? "");
                  }} className="min-w-0 flex-1 rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2 text-sm" />
                <button ref={scanButton} type="button" aria-label="Pindai kode santri" title="Pindai QR atau barcode santri"
                  onClick={() => setScanOpen(true)} className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[color:var(--inv-lagoon)] text-white hover:bg-[#1f2a34]">
                  <Camera aria-hidden="true" size={20} />
                </button>
              </div>
              <p id={`${pickerId}-code-help`} role="status" className="mt-1 text-xs text-[#526173]">{scanNotice || (typedCode && !selectedStudent ? "Kode belum cocok. Periksa kode dan filter kamar." : "Ketik kode atau pindai kartu untuk mengisi nama otomatis.")}</p>
            </div>
            <div>
              <label htmlFor={`${pickerId}-student`} className="block text-xs font-semibold mb-1">Cari dan pilih santri <span aria-hidden="true" className="text-red-500">*</span></label>
              <div className="relative">
                <Search aria-hidden="true" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#465565] pointer-events-none" />
                <input id={`${pickerId}-student`} list={`${pickerId}-options`} aria-label="Pilih santri" required autoComplete="off"
                  placeholder="Nama atau kode santri…" value={selectedStudent ? studentLabel(selectedStudent) : searchQuery}
                  onFocus={e => { if (selectedStudent) e.currentTarget.select(); }}
                  onChange={e => {
                    const text = e.target.value;
                    const match = roomStudents.find(s => studentLabel(s) === text);
                    setTypedCode("");
                    setScanNotice("");
                    setSearchQuery(match ? "" : text);
                    handleStudentChange(match?.id ?? "");
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] pl-9 pr-3 py-2 text-sm" />
                <datalist id={`${pickerId}-options`}>
                  {filteredStudents.map(s => <option key={s.id} value={studentLabel(s)} label={`${s.kode} · ${getRoomName(s.kamar_id)}`} />)}
                </datalist>
              </div>
              {!selectedStudent && <p role="status" className="mt-1 text-xs text-[#526173]">{filteredStudents.length ? "Pilih santri dari saran yang muncul." : "Tidak ada santri yang cocok. Ubah pencarian atau filter kamar."}</p>}
            </div>
          </div>

          {!showPhotoInput && (
            <ClothingRules paged canAdvance={Boolean(selectedStudent)} key={studentId ?? ""} onContinue={() => setShowPhotoInput(true)} categories={categories} reminderKey={selectedStudent ? `staff:${selectedStudent.id}` : undefined} />
          )}
          {selectedStudent && showPhotoInput && <>
          {/* Langkah 2: Kategori Pakaian */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-[#465565] mb-1.5">
              2. Kategori Pakaian <span className="text-red-500">*</span>
            </label>
            <select
              required
              autoFocus
              aria-label="Kategori pakaian"
              value={selectedCategory?.id ?? ""}
              onChange={(e) => setKategoriId(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2 text-sm font-medium text-[color:var(--inv-lagoon)]"
            >
              <option value="">{available.length ? "Pilih kategori pakaian" : checkingCapacity ? "Memeriksa kategori…" : "Tidak ada kategori tersedia"}</option>
              {available.map((c) => <option key={c.id} value={c.id}>{c.nama}{c.batas_jumlah !== undefined ? ` (${formatCategoryLimit(c.nama, c.batas_jumlah)})` : ""}</option>)}
            </select>
            <NameTagGuide nama={selectedCategory?.nama} />
            {checkingCapacity && <p role="status" className="text-sm">Memeriksa ketersediaan kategori…</p>}
            {hasLimits && currentCapacity && !currentCapacity.counts && <p role="status" className="text-sm">
              Batas kategori belum dapat diperiksa. <button type="button" className="text-button" onClick={() => {
                setCapacity(null);
                setCapacityVersion(version => version + 1);
              }}>Coba lagi</button>
            </p>}
          </div>

          {/* Langkah 3: Ambil / Pilih Foto */}
          <div className="space-y-2.5">
            <span className="block text-xs font-bold uppercase tracking-wider text-[#465565]">
              3. Foto pakaian <span className="text-red-500">*</span>
            </span>

            <div className="grid grid-cols-2 gap-3">
              <label
                className={`min-h-[54px] px-3 py-2.5 rounded-xl bg-[color:var(--inv-lagoon)] hover:bg-[#1f2a34] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm ${
                  compressing || saving ? "opacity-60 pointer-events-none" : ""
                }`}
              >
                <Camera size={20} />
                <span>Buka Kamera</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  disabled={compressing || saving}
                  onChange={(e) => void handleSelectPhoto(e)}
                />
              </label>

              <label
                className={`min-h-[54px] px-3 py-2.5 rounded-xl border-2 border-[color:var(--inv-lagoon)] bg-[color:var(--inv-cream)] hover:bg-[color-mix(in_srgb,var(--inv-blush)_50%,var(--inv-cream))] text-[color:var(--inv-lagoon)] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  compressing || saving ? "opacity-60 pointer-events-none" : ""
                }`}
              >
                <FolderOpen size={20} className="text-[color:var(--inv-lagoon)]" />
                <span>Pilih Galeri</span>
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  disabled={compressing || saving}
                  onChange={(e) => void handleSelectPhoto(e)}
                />
              </label>
            </div>

            {compressing && (
              <div className="rounded-xl border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] px-3.5 py-3 flex items-center gap-2.5 text-xs font-medium text-[#465565]">
                <Loader2 size={16} className="animate-spin text-[color:var(--inv-lagoon)]" />
                <span>Menyiapkan foto…</span>
              </div>
            )}

            {compressed && (
              <div className="space-y-2.5 pt-1">
                {/* Banner konfirmasi identitas santri agar tidak salah santri */}
                {selectedStudent ? (
                  <div
                    className="rounded-xl border border-[color:var(--inv-sage)] bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] px-3.5 py-2.5 flex items-center gap-2.5"
                    role="note"
                  >
                    <ShieldCheck size={18} className="text-[color:var(--inv-lagoon)] shrink-0" />
                    <div className="min-w-0 text-xs text-[color:var(--inv-lagoon)]">
                      <span className="block text-[11px] font-semibold uppercase tracking-wide text-[color:var(--inv-lagoon)]">
                        Konfirmasi Santri
                      </span>
                      <strong className="block truncate">
                        {selectedStudent.nama} · {selectedStudent.kode} ·{" "}
                        {getRoomName(selectedStudent.kamar_id)}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 font-medium">
                    Pilih santri di atas untuk mengonfirmasi pemilik foto ini.
                  </div>
                )}

                {/* Pratinjau foto + ukuran WebP */}
                <div className="rounded-xl border border-[color:var(--inv-mist)] bg-[color-mix(in_srgb,var(--inv-mist)_22%,var(--inv-cream))] p-3 flex items-center gap-3">
                  <img
                    src={compressed.previewUrl}
                    alt="Pratinjau foto pakaian"
                    className="w-20 h-20 rounded-lg object-cover border border-[color:var(--inv-mist)] shrink-0 bg-[color:var(--inv-cream)]"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[color:var(--inv-lagoon)]">
                      Foto siap disimpan
                    </p>
                    {compressed.warnings.length > 0 && (
                      <p className="mt-1 text-[11px] font-medium text-amber-700" role="status">
                        {compressed.warnings.includes("gelap") && "Foto terlihat gelap. "}
                        {compressed.warnings.includes("buram") && "Foto terlihat buram. "}
                        Anda tetap bisa menyimpan, tapi pertimbangkan ambil ulang.
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={clearPhoto}
                    disabled={saving}
                    aria-label="Hapus foto pratinjau"
                    className="w-9 h-9 rounded-lg border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] text-[#465565] hover:text-[#773e48] hover:border-[color:var(--inv-rose)] flex items-center justify-center shrink-0 transition-colors"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {compressed && selectedStudent && (
            <ClothingMatchPanel
              key={compressed.checksum}
              studentId={selectedStudent.id}
              photo={compressed}
              categories={available}
              api={api}
              disabled={saving || compressing}
              onBusy={setSaving}
              onDone={async (categoryName, createdCategoryId) => {
                if (createdCategoryId) markCreated(selectedStudent.id, createdCategoryId);
                setSavedSuccess({
                  studentId: selectedStudent.id,
                  studentName: selectedStudent.nama,
                  studentCode: selectedStudent.kode,
                  roomName: getRoomName(selectedStudent.kamar_id),
                  categoryName,
                });
                await onSaved(selectedStudent.id, false);
              }}
            />
          )}

          <details>
            <summary className="cursor-pointer rounded-xl px-3 py-2 text-sm font-semibold">Detail tambahan (opsional)</summary>
            <div className="space-y-3 px-3 pb-2">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-[#465565] mb-1.5">
                Warna
              </label>
              <div className="flex flex-wrap gap-2 mb-2">
                {QUICK_COLORS.map((c) => {
                  const active = warna.trim().toLowerCase() === c.toLowerCase();
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setWarna(active ? "" : c)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                        active
                          ? "bg-[color:var(--inv-lagoon)] border-[color:var(--inv-lagoon)] text-white"
                          : "bg-[color:var(--inv-cream)] border-[color:var(--inv-mist)] text-[color:var(--inv-lagoon)] hover:border-[color:var(--inv-lagoon)]"
                      }`}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                value={warna}
                maxLength={80}
                onChange={(e) => setWarna(e.target.value)}
                placeholder="Atau ketik warna lain (mis. Biru dongker)"
                className="w-full min-h-[42px] rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2 text-sm text-[color:var(--inv-lagoon)] placeholder:text-[#5f6e7d]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[color:var(--inv-lagoon)] mb-1">
                Ciri khusus
              </label>
              <input
                type="text"
                value={ciriKhusus}
                maxLength={240}
                onChange={(e) => setCiriKhusus(e.target.value)}
                placeholder="Contoh: Bordir nama di kerah, kancing putih"
                className="w-full min-h-[42px] rounded-xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] px-3 py-2 text-sm text-[color:var(--inv-lagoon)] placeholder:text-[#5f6e7d]"
              />
            </div>
            </div>
          </details>

          {/* Tombol Simpan Utama */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={saving || compressing || !selectedCategory}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[color:var(--inv-lagoon)] hover:bg-[#1f2a34] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors shadow-sm"
            >
              {saving ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>{saveStep || "Menyimpan…"}</span>
                </>
              ) : (
                <span>Simpan Foto</span>
              )}
            </button>
          </div>
          </>}
          </fieldset>
        </form>
      )}
    </section>
  );
}