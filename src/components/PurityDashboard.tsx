import { BedDouble, ChevronRight, Layers3, type LucideIcon } from "lucide-react";
import "./RoomDashboard.css";

const nf = new Intl.NumberFormat("id-ID");
export const fmt = (n: number) => nf.format(n);

export function MiniStat({
  title,
  amount,
  delta,
  positive = true,
  icon: Icon,
  onClick,
}: {
  title: string;
  amount: string;
  delta?: string;
  positive?: boolean;
  icon: LucideIcon;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      className={`card flex items-center justify-between gap-3 !py-[18px] ${
        onClick ? "cursor-pointer transition hover:shadow-md" : ""
      }`}
    >
      <div className="min-w-0">
        <p className="truncate text-xs font-bold text-muted">{title}</p>
        <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-lg font-bold text-ink">
          {amount}
          {delta && (
            <span
              className={`text-xs font-bold ${positive ? "text-green-500" : "text-red-500"}`}
            >
              {delta}
            </span>
          )}
        </p>
      </div>
      <span className="icon-box h-[45px] w-[45px]">
        <Icon size={22} strokeWidth={2.2} />
      </span>
    </div>
  );
}

type RoomProgress = {
  id: string;
  kode: string;
  nama: string;
  total_santri: number;
  santri_terdata: number;
  santri_difoto?: number;
};

const percent = new Intl.NumberFormat("id-ID", { style: "percent", maximumFractionDigits: 1 });
const natural = new Intl.Collator("id-ID", { numeric: true, sensitivity: "base" });
const santriCount = (recorded: number, total: number) => `${fmt(recorded)} dari ${fmt(total)} santri`;
const rayons = ["ASIYAH", "ASMAA", "DZATURRIQA", "FATIMAH", "KHADIJAH", "MARYAM"] as const;
const kelas10Rooms = new Set(["RUFAIDAH", "KHAULAH", "ARWA", "MARIYAH", "HAMNAH", "RAYHANAH"]);
const roomGroups = [...rayons, "KELAS 10", "Lainnya"] as const;
const normalize = (value: string) => value.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]/g, "");

function roomRayon({ kode, nama }: RoomProgress) {
  if ([kode, nama].some((value) => kelas10Rooms.has(value.trim().toUpperCase()))) return "KELAS 10";
  const code = normalize(kode);
  if (code === "001" || code.startsWith("BELUM")) return "Lainnya";
  const name = normalize(nama).replace(/^(KAMAR)?(RAYON)?/, "");
  return rayons.find((rayon) => code.startsWith(rayon))
    ?? rayons.find((rayon) => name.startsWith(rayon))
    ?? "Lainnya";
}

export function RoomDashboard({ rooms, onOpenRoom, busy, error, onRetry }: {
  rooms: RoomProgress[] | null;
  busy: boolean;
  error: string;
  onRetry: () => void;
  onOpenRoom?: (id: string) => void;
}) {
  const groups = new Map<(typeof roomGroups)[number], RoomProgress[]>(
    roomGroups.map((rayon) => [rayon, []]),
  );
  const Card = onOpenRoom ? "button" : "article";
  let total = 0;
  let recorded = 0;
  for (const room of rooms ?? []) {
    groups.get(roomRayon(room))?.push(room);
    total += room.total_santri;
    recorded += room.santri_terdata;
  }

  return (
    <div className="room-dashboard">
      <section className="room-dashboard__hero">
        <div>
          <div className="room-dashboard__hero-label"><Layers3 size={17} aria-hidden /> Pendataan pakaian</div>
          <h2>Ringkasan Kamar</h2>
          <p>Santri terdata jika sudah memiliki minimal satu pakaian aktif.</p>
        </div>
        <div className="room-dashboard__summary">
          <div className="room-dashboard__summary-heading">
            <h3>Progres Keseluruhan</h3>
            {total > 0 && <strong>{percent.format(recorded / total)}</strong>}
          </div>
          {total > 0 ? (
            <>
              <p>{santriCount(recorded, total)} terdata</p>
              <progress aria-label="Progres seluruh kamar" value={recorded} max={total} />
            </>
          ) : (
            <p>{!rooms ? "Belum tersedia" : rooms.length ? "Belum ada santri di kamar dalam cakupan akses Anda." : "Tidak ada kamar untuk dihitung."}</p>
          )}
        </div>
      </section>
      <section className="room-dashboard__rooms">
        <div className="room-dashboard__heading">
          <div>
            <h2>Seluruh Kamar</h2>
            <p>{onOpenRoom ? "Pilih kamar untuk melihat daftar santri." : "Pantau pendataan dan foto per kamar."}</p>
          </div>
          {rooms && <span className="room-dashboard__badge">{fmt(rooms.length)} kamar</span>}
        </div>
        {busy && <p className="room-dashboard__state" role="status">{rooms ? "Memperbarui data kamar…" : "Memuat data kamar…"}</p>}
        {!busy && error && (
          <div className="room-dashboard__error">
            <p role="alert">{rooms ? `Menampilkan data terakhir. Gagal memperbarui data kamar: ${error}` : `Gagal memuat data kamar: ${error}`}</p>
            <button type="button" onClick={onRetry}>Coba lagi</button>
          </div>
        )}
        {!busy && !error && !rooms && <p className="room-dashboard__state">Data kamar belum tersedia.</p>}
        {rooms?.length === 0 && <p className="room-dashboard__state">Tidak ada kamar dalam cakupan akses Anda.</p>}
        {[...groups].map(([rayon, list]) => list.length > 0 && (
          <section className="room-dashboard__rayon" data-rayon={rayon} key={rayon}>
            <div className="room-dashboard__rayon-heading">
              <h3>{rayon}</h3>
              <span className="room-dashboard__badge">{fmt(list.length)} kamar</span>
            </div>
            <div className="room-dashboard__grid">
              {list.sort((a, b) => natural.compare(a.kode.trim(), b.kode.trim()) || natural.compare(a.nama, b.nama)).map((room) => (
                <Card className="room-dashboard__room" key={room.id} {...(onOpenRoom ? { type: "button" as const, onClick: () => onOpenRoom(room.id) } : {})}>
                  <span className="room-dashboard__room-heading">
                    <BedDouble className="room-dashboard__bed" size={19} aria-hidden />
                    <span>
                      <strong>{room.nama}</strong>
                      {room.kode !== room.nama && <span className="room-dashboard__code">{room.kode}</span>}
                    </span>
                    {onOpenRoom && <ChevronRight className="room-dashboard__chevron" size={17} aria-hidden />}
                  </span>
                  <span className="room-dashboard__room-count">{santriCount(room.santri_terdata, room.total_santri)}{room.santri_difoto !== undefined && " sudah didata"}</span>
                  {room.total_santri > 0 && (
                    <progress aria-hidden="true" value={room.santri_terdata} max={room.total_santri} />
                  )}
                  {room.santri_difoto !== undefined && <>
                    <span className="room-dashboard__room-count">{santriCount(room.santri_difoto, room.total_santri)} sudah difoto</span>
                    {room.total_santri > 0 && <progress aria-hidden="true" value={room.santri_difoto} max={room.total_santri} />}
                  </>}
                </Card>
              ))}
            </div>
          </section>
        ))}
      </section>
    </div>
  );
}