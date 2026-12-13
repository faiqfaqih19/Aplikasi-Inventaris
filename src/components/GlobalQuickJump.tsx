import { useEffect, useId, useMemo, useRef, useState } from "react";
import { PENDATAAN_STATUS_LABEL } from "../lib/database-types";
import type { PendataanStatus } from "../lib/database-types";

export type QuickJumpNavItem = { key: string; label: string; group: string };

export type GlobalQuickJumpProps = {
  open: boolean;
  students: Array<{ id: string; kode: string; nama: string; kelas: string; kamar_id: string; status_pendataan: string }>;
  rooms: Array<{ id: string; kode: string; nama: string }>;
  categories: Array<{ id: string; nama: string; aktif: boolean }>;
  navItems: QuickJumpNavItem[];
  onClose: () => void;
  onSelectStudent: (santriId: string) => void;
  onSelectRoom: (kamarId: string) => void;
  onSelectPage: (pageKey: string) => void;
};

type Result = {
  kind: "page" | "room" | "student" | "category";
  id: string;
  label: string;
  description: string;
};

const groups: { kind: Result["kind"]; label: string }[] = [
  { kind: "page", label: "Halaman" },
  { kind: "room", label: "Kamar" },
  { kind: "student", label: "Santri" },
  { kind: "category", label: "Kategori" },
];

function normalize(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[_-]/g, " ").trim();
}

/** The parent controls opening, including the Cmd/Ctrl+K shortcut. */
export function GlobalQuickJump({ open, ...props }: GlobalQuickJumpProps) {
  if (!open) return null;
  return <QuickJumpDialog {...props} />;
}

function QuickJumpDialog({ students, rooms, categories, navItems, onClose, onSelectStudent, onSelectRoom, onSelectPage }: Omit<GlobalQuickJumpProps, "open">) {
  const titleId = useId();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [categoryInfo, setCategoryInfo] = useState("");

  const categoryPage = useMemo(() => (
    navItems.find(({ key, label }) => /^(kategori|categories|category|kategori pakaian)$/.test(normalize(key)) || /^(kategori|categories|category|kategori pakaian)$/.test(normalize(label)))
    ?? navItems.find(({ key, label }) => /\b(kategori|categories|category)\b/.test(normalize(`${key} ${label}`)))
  ), [navItems]);

  const results = useMemo(() => {
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    const matches = (...fields: string[]) => {
      const text = normalize(fields.join(" "));
      return terms.every((term) => text.includes(term));
    };
    const roomsById = new Map(rooms.map((room) => [room.id, room]));
    const found: Result[] = [];
    for (const page of navItems) {
      if (matches("Halaman", page.label, page.group, page.key)) {
        found.push({ kind: "page", id: page.key, label: page.label, description: page.group });
      }
    }
    for (const room of rooms) {
      if (matches("Kamar", room.nama, room.kode)) {
        found.push({ kind: "room", id: room.id, label: room.nama, description: room.kode });
      }
    }
    let studentCount = 0;
    for (const student of students) {
      const room = roomsById.get(student.kamar_id);
      const status = PENDATAAN_STATUS_LABEL[student.status_pendataan as PendataanStatus] || student.status_pendataan;
      if (matches("Santri", student.nama, student.kode, student.kelas, room?.nama ?? "", room?.kode ?? "", status)) {
        found.push({ kind: "student", id: student.id, label: student.nama, description: [student.kode, student.kelas, room?.nama, status].filter(Boolean).join(" · ") });
        if (++studentCount === 12) break;
      }
    }
    for (const category of categories) {
      const status = category.aktif ? "Aktif" : "Nonaktif";
      if (matches("Kategori", category.nama, status)) {
        found.push({ kind: "category", id: category.id, label: category.nama, description: status });
      }
    }
    return found;
  }, [query, navItems, rooms, students, categories]);

  const currentIndex = Math.min(activeIndex, results.length - 1);
  const activeResult = results[currentIndex];
  const optionId = (index: number) => `${listId}-${index}`;

  useEffect(() => {
    const previousFocus = document.activeElement;
    inputRef.current?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    if (currentIndex >= 0) document.getElementById(`${listId}-${currentIndex}`)?.scrollIntoView?.({ block: "nearest" });
  }, [currentIndex, listId]);

  function select(result: Result) {
    if (result.kind === "category" && !categoryPage) {
      setCategoryInfo(`${result.label} · ${result.description}. Halaman kategori tidak tersedia.`);
      return;
    }
    onClose();
    if (result.kind === "page") onSelectPage(result.id);
    else if (result.kind === "room") onSelectRoom(result.id);
    else if (result.kind === "student") onSelectStudent(result.id);
    else if (categoryPage) onSelectPage(categoryPage.key);
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-[color-mix(in_srgb,var(--inv-lagoon)_55%,transparent)] p-4 pt-[min(12vh,5rem)]"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[80dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[color:var(--inv-mist)] bg-[color:var(--inv-cream)] text-[color:var(--inv-lagoon)] shadow-2xl"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === "Tab") {
            event.preventDefault();
            inputRef.current?.focus();
          }
        }}
      >
        <h2 id={titleId} className="sr-only">Pencarian cepat</h2>
        <div className="flex items-center gap-2 border-b border-[color:var(--inv-mist)] px-4 py-3">
          <input
            ref={inputRef}
            role="combobox"
            aria-label="Cari halaman, kamar, santri, atau kategori"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded="true"
            aria-activedescendant={activeResult ? optionId(currentIndex) : undefined}
            placeholder="Cari halaman, kamar, santri, kategori…"
            autoComplete="off"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); setCategoryInfo(""); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (results.length) {
                  const step = event.key === "ArrowDown" ? 1 : -1;
                  setActiveIndex((Math.max(0, currentIndex) + step + results.length) % results.length);
                }
              } else if (event.key === "Enter" && activeResult) {
                event.preventDefault();
                select(activeResult);
              }
            }}
            className="min-w-0 flex-1 rounded-lg px-2 py-2 text-sm focus-visible:outline focus-visible:outline-[#773e48]"
          />
          <button type="button" tabIndex={-1} aria-label="Tutup pencarian cepat" onClick={onClose} className="rounded border border-[color:var(--inv-mist)] px-2 py-1 text-xs text-[#465565] hover:bg-[color-mix(in_srgb,var(--inv-blush)_50%,var(--inv-cream))]">Esc</button>
        </div>
        <div className="min-h-0 overflow-y-auto p-2">
          <div id={listId} role="listbox" aria-label="Hasil pencarian">
            {groups.map(({ kind, label }) => {
              const groupResults = results.flatMap((result, index) => result.kind === kind ? [{ result, index }] : []);
              if (!groupResults.length) return null;
              const headingId = `${listId}-${kind}`;
              return (
                <div key={kind} role="group" aria-labelledby={headingId} className="mb-1">
                  <div id={headingId} className="px-3 py-1 text-xs font-semibold uppercase tracking-wide text-[#465565]">{label}</div>
                  {groupResults.map(({ result, index }) => (
                    <div
                      key={result.id}
                      id={optionId(index)}
                      role="option"
                      aria-selected={index === currentIndex}
                      onPointerMove={() => setActiveIndex(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => select(result)}
                      className={`cursor-pointer rounded-lg px-3 py-2 text-sm ${index === currentIndex ? "bg-[color-mix(in_srgb,var(--inv-sage)_32%,var(--inv-cream))] text-[color:var(--inv-lagoon)]" : "text-[color:var(--inv-lagoon)]"}`}
                    >
                      <div className="font-medium">{result.label}</div>
                      {result.description && <div className="text-xs text-[#465565]">{result.description}</div>}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          {!results.length && <p role="status" className="px-3 py-5 text-sm text-[#465565]">Tidak ada hasil.</p>}
        </div>
        <footer className="border-t border-[color:var(--inv-mist)] px-4 py-2 text-xs text-[#465565]">
          {categoryInfo && <p role="status" className="mb-1 text-[color:var(--inv-lagoon)]">{categoryInfo}</p>}
          <p>↑ ↓ Pilih · Enter Buka · Esc Tutup</p>
        </footer>
      </section>
    </div>
  );
}
