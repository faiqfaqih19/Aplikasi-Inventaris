import type { ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowRight,
  BadgeCheck,
  Camera,
  CircleCheck,
  CircleDashed,
  Clock,
  CloudAlert,
  FileUp,
  Send,
  Shirt,
  UserCheck,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";

export type StatusPendataan =
  | "belum_dimulai"
  | "diproses"
  | "menunggu_verifikasi"
  | "perlu_perbaikan"
  | "terverifikasi";

export const STATUS_LABEL: Record<StatusPendataan, string> = {
  belum_dimulai: "Belum dimulai",
  diproses: "Diproses",
  menunggu_verifikasi: "Menunggu verifikasi",
  perlu_perbaikan: "Perlu perbaikan",
  terverifikasi: "Terverifikasi",
};

export type DashboardTotals = {
  santri: number;
  belum_dimulai: number;
  diproses: number;
  menunggu_verifikasi: number;
  perlu_perbaikan: number;
  terverifikasi: number;
  pakaian_aktif: number;
  foto_siap: number;
};

export type DashboardRoomStat = {
  id: string;
  kode: string;
  nama: string;
  total_santri: number;
  terverifikasi: number;
  menunggu_verifikasi: number;
  perlu_perbaikan: number;
  diproses: number;
  belum_dimulai: number;
};

export type KamarRowData = {
  id: string;
  kode: string;
  nama: string;
  musyrifah: string[];
  santri: number;
  terverifikasi: number;
  fotoGagal: number;
};

export type AktivitasItem = {
  jenis: "verifikasi" | "perbaikan" | "sync_gagal" | "impor" | "foto" | "ajukan";
  judul: string;
  waktu: string;
};

const nf = new Intl.NumberFormat("id-ID");
export const fmt = (n: number) => nf.format(n);

export function Section({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`grid gap-6 ${className}`}>{children}</div>;
}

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

export function ProgressHero({
  verified,
  total,
  onOpenSantri,
}: {
  verified: number;
  total: number;
  onOpenSantri: () => void;
}) {
  const pct = total > 0 ? Math.round((verified / total) * 100) : 0;
  const r = 54;
  const c = 2 * Math.PI * r;
  return (
    <div className="card flex flex-col gap-5 md:flex-row md:items-stretch">
      <div className="flex flex-1 flex-col">
        <p className="mb-1 text-sm font-bold text-muted">Progres pendataan</p>
        <h2 className="mb-2.5 text-lg font-bold text-ink">
          Katalog Pakaian Santri
        </h2>
        <p className="mb-5 text-sm text-muted">
          Setiap santri dicatat lengkap dengan foto pakaian, lalu diperiksa
          koordinator. Target: {fmt(total)} santri terverifikasi dengan foto
          maksimal 1 MB.
        </p>
        <button
          type="button"
          onClick={onOpenSantri}
          className="group mt-auto inline-flex w-fit items-center gap-1 text-sm font-bold text-ink hover:text-teal-400"
        >
          Lihat daftar santri
          <ArrowRight size={16} className="transition group-hover:translate-x-1" />
        </button>
      </div>
      <div className="relative flex min-h-[190px] items-center justify-center overflow-hidden rounded-card bg-teal-300 md:w-[290px] lg:w-[42%]">
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
          aria-hidden
        >
          <circle cx="0" cy="0" r="120" fill="none" stroke="white" strokeWidth="2" />
          <circle
            cx="100%"
            cy="100%"
            r="110"
            fill="none"
            stroke="white"
            strokeWidth="2"
          />
          <circle
            cx="100%"
            cy="100%"
            r="70"
            fill="none"
            stroke="white"
            strokeWidth="2"
          />
        </svg>
        <div className="relative flex items-center gap-4 px-4 text-white">
          <svg
            width="132"
            height="132"
            viewBox="0 0 132 132"
            role="img"
            aria-label={`${pct}% terverifikasi`}
          >
            <circle
              cx="66"
              cy="66"
              r={r}
              fill="none"
              stroke="rgba(255,255,255,0.3)"
              strokeWidth="12"
            />
            <circle
              cx="66"
              cy="66"
              r={r}
              fill="none"
              stroke="white"
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={`${(pct / 100) * c} ${c}`}
              transform="rotate(-90 66 66)"
            />
            <text
              x="66"
              y="64"
              textAnchor="middle"
              fill="white"
              fontSize="28"
              fontWeight="700"
            >
              {pct}%
            </text>
            <text x="66" y="84" textAnchor="middle" fill="white" fontSize="11">
              terverifikasi
            </text>
          </svg>
          <div className="text-sm leading-6">
            <p className="text-2xl font-bold">{fmt(verified)}</p>
            <p className="opacity-90">dari {fmt(total)} santri</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DriveSyncCard({
  pending,
  failed,
  synced,
  statusText,
  actionLabel,
  onAction,
}: {
  pending: number;
  failed: number;
  synced: number;
  statusText: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="card !p-4">
      <div className="dark-gradient relative flex h-full min-h-[230px] flex-col overflow-hidden rounded-card p-5 text-white">
        <svg
          className="pointer-events-none absolute -right-10 -bottom-10 h-56 w-56 opacity-10"
          viewBox="0 0 24 24"
          aria-hidden
        >
          <path
            fill="white"
            d="M7.7 3h8.6l5.4 9.4-4.3 7.6H6.6L2.3 12.4 7.7 3Zm1.2 2-4.2 7.4 3.1 5.6 4.2-7.4L8.9 5Zm2.3 0 4.2 7.4h6.3L17.5 5h-6.3Zm-1.1 13h8.4l3.1-5.6h-8.4L10.1 18Z"
          />
        </svg>
        <h3 className="mb-1 text-lg font-bold">Antrean Sinkron & Verifikasi</h3>
        <p className="mb-5 text-sm text-white/70">
          Foto pakaian disimpan aman di R2 privat. Pendataan tetap berjalan
          lancar tanpa menunggu proses arsip.
        </p>
        <div className="mb-5 grid grid-cols-3 gap-2">
          <SyncStat label="Menunggu" value={fmt(pending)} />
          <SyncStat label="Perbaikan" value={fmt(failed)} warn={failed > 0} />
          <SyncStat label="Foto Siap" value={fmt(synced)} />
        </div>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-white/70">{statusText}</span>
          <button
            type="button"
            onClick={onAction}
            className="group inline-flex items-center gap-1 text-sm font-bold text-white hover:text-teal-300"
          >
            {actionLabel}{" "}
            <ArrowRight size={16} className="transition group-hover:translate-x-1" />
          </button>
        </div>
      </div>
    </div>
  );
}

function SyncStat({
  label,
  value,
  warn,
}: {
  label: string;
  value: string;
  warn?: boolean;
}) {
  return (
    <div className="rounded-box bg-white/10 px-3 py-2.5 backdrop-blur">
      <p className={`text-lg font-bold ${warn ? "text-red-300" : ""}`}>
        {value}
      </p>
      <p className="text-[11px] text-white/70">{label}</p>
    </div>
  );
}

function DarkTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number; color?: string }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg bg-ink/95 px-3 py-2 text-xs text-white shadow-lg">
      <p className="mb-1 font-bold">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-1.5">
          <span
            className="h-2 w-2 rounded-full"
            style={{ background: p.color === "#fff" ? "#4FD1C5" : p.color }}
          />
          {p.name}: <b>{fmt(p.value ?? 0)}</b>
        </p>
      ))}
    </div>
  );
}

const STATUS_SHORT: Record<string, string> = {
  belum_dimulai: "Belum",
  diproses: "Diproses",
  menunggu_verifikasi: "Menunggu",
  perlu_perbaikan: "Perbaikan",
};

const STATUS_ICON: Record<
  Exclude<StatusPendataan, "terverifikasi">,
  LucideIcon
> = {
  belum_dimulai: CircleDashed,
  diproses: Clock,
  menunggu_verifikasi: Send,
  perlu_perbaikan: Wrench,
};

export function UploadActivity({
  data,
  counts,
  total,
  subtitle,
}: {
  data: { label: string; nilai: number }[];
  counts: Record<StatusPendataan, number>;
  total: number;
  subtitle: string;
}) {
  const keys = Object.keys(STATUS_ICON) as (keyof typeof STATUS_ICON)[];
  const safeTotal = Math.max(total, 1);
  return (
    <div className="card">
      <div className="dark-gradient mb-6 h-[220px] rounded-card px-2 pt-5 pb-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 4, right: 12, left: -8, bottom: 0 }}
          >
            <XAxis dataKey="label" hide />
            <YAxis
              tick={{ fill: "#fff", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              width={44}
              allowDecimals={false}
            />
            <Tooltip
              cursor={{ fill: "rgba(255,255,255,0.08)" }}
              content={<DarkTooltip />}
            />
            <Bar
              dataKey="nilai"
              name="Santri"
              fill="#fff"
              radius={[8, 8, 8, 8]}
              barSize={12}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <h3 className="text-lg font-bold text-ink">Status Pendataan</h3>
      <p className="mb-6 text-sm text-muted">{subtitle}</p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
        {keys.map((k) => {
          const Icon = STATUS_ICON[k];
          const pct = Math.round((counts[k] / safeTotal) * 100);
          return (
            <div key={k} className="min-w-0">
              <div className="mb-1.5 flex items-center gap-2">
                <span className="icon-box h-[25px] w-[25px] rounded-md">
                  <Icon size={13} strokeWidth={2.6} />
                </span>
                <span
                  className="truncate text-xs font-bold text-muted"
                  title={STATUS_LABEL[k]}
                >
                  {STATUS_SHORT[k]}
                </span>
              </div>
              <p className="mb-2 text-lg font-bold text-ink">{counts[k]}</p>
              <div className="h-[3px] w-full overflow-hidden rounded bg-line">
                <div
                  className="h-full rounded bg-teal-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ProgressChart({
  data,
  verifiedCount,
  totalCount,
}: {
  data: { label: string; dicatat: number; terverifikasi: number }[];
  verifiedCount: number;
  totalCount: number;
}) {
  const pct = totalCount > 0 ? Math.round((verifiedCount / totalCount) * 100) : 0;
  return (
    <div className="card flex flex-col">
      <h3 className="text-lg font-bold text-ink">Progres Santri per Kamar</h3>
      <p className="mb-2 text-sm text-muted">
        <span className="font-bold text-green-500">({pct}%)</span> santri sudah
        terverifikasi dari {fmt(totalCount)} total santri
      </p>
      <div className="mb-3 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-teal-300" />
          Sudah dicatat
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-ink" />
          Terverifikasi
        </span>
      </div>
      <div className="min-h-[300px] flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data}
            margin={{ top: 10, right: 8, left: -18, bottom: 0 }}
          >
            <defs>
              <linearGradient id="gTeal" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4FD1C5" stopOpacity={0.8} />
                <stop offset="100%" stopColor="#4FD1C5" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="gInk" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2D3748" stopOpacity={0.8} />
                <stop offset="100%" stopColor="#2D3748" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="5 5"
              vertical={false}
              stroke="#e2e8f0"
            />
            <XAxis
              dataKey="label"
              tick={{ fill: "#a0aec0", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={16}
            />
            <YAxis
              tick={{ fill: "#a0aec0", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <Tooltip content={<DarkTooltip />} />
            <Area
              type="monotone"
              dataKey="dicatat"
              name="Sudah dicatat"
              stroke="#4FD1C5"
              strokeWidth={3}
              fill="url(#gTeal)"
            />
            <Area
              type="monotone"
              dataKey="terverifikasi"
              name="Terverifikasi"
              stroke="#2D3748"
              strokeWidth={3}
              fill="url(#gInk)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

const AVATAR_COLORS = [
  "bg-teal-300",
  "bg-indigo-400",
  "bg-orange-400",
  "bg-pink-400",
  "bg-sky-500",
  "bg-emerald-500",
];
const initials = (name: string) =>
  name
    .replace(/^Ustadzah\s+/i, "")
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "M";

export function KamarTable({
  data,
  onSelectRoom,
}: {
  data: KamarRowData[];
  onSelectRoom?: (kamarId: string) => void;
}) {
  const selesai = data.filter(
    (k) => k.santri > 0 && k.terverifikasi === k.santri,
  ).length;
  return (
    <div className="card overflow-hidden !px-0">
      <div className="mb-4 px-[22px]">
        <h3 className="text-lg font-bold text-ink">Progres per Kamar</h3>
        <p className="flex items-center gap-1 text-sm text-muted">
          <CircleCheck size={15} className="text-teal-300" />
          <span className="font-bold">
            {selesai} dari {data.length}
          </span>{" "}
          kamar selesai diverifikasi
        </p>
      </div>

      {data.length === 0 ? (
        <p className="px-[22px] py-6 text-sm text-muted">
          Belum ada data kamar yang terdaftar.
        </p>
      ) : (
        <>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[560px] text-left">
              <thead>
                <tr className="border-b border-line text-[10px] font-bold uppercase text-muted">
                  <th className="py-3 ps-[22px] pe-3">Kamar</th>
                  <th className="px-3 py-3">Musyrifah</th>
                  <th className="px-3 py-3">Santri</th>
                  <th className="py-3 ps-3 pe-[22px]">Terverifikasi</th>
                </tr>
              </thead>
              <tbody>
                {data.map((k, i) => (
                  <tr
                    key={k.id}
                    onClick={onSelectRoom ? () => onSelectRoom(k.id) : undefined}
                    className={`${i < data.length - 1 ? "border-b border-line" : ""} ${
                      onSelectRoom ? "cursor-pointer hover:bg-page/60" : ""
                    }`}
                  >
                    <td className="py-3.5 ps-[22px] pe-3">
                      <div className="flex items-center gap-3">
                        <span className="icon-box h-8 w-8 rounded-lg text-[11px] font-bold">
                          {k.kode}
                        </span>
                        <div>
                          <p className="text-sm font-bold text-ink">{k.nama}</p>
                          {k.fotoGagal > 0 && (
                            <p className="text-[11px] text-red-500">
                              {k.fotoGagal} santri perlu perbaikan
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3.5">
                      <Avatars names={k.musyrifah} />
                    </td>
                    <td className="px-3 py-3.5 text-sm font-bold text-ink">
                      {k.santri}
                    </td>
                    <td className="py-3.5 ps-3 pe-[22px]">
                      <ProgressCell done={k.terverifikasi} total={k.santri} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-line sm:hidden">
            {data.map((k) => (
              <li
                key={k.id}
                onClick={onSelectRoom ? () => onSelectRoom(k.id) : undefined}
                className="px-[22px] py-3.5"
              >
                <div className="mb-2.5 flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="icon-box h-8 w-8 rounded-lg text-[11px] font-bold">
                      {k.kode}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-ink">
                        {k.nama}
                      </p>
                      <p className="text-[11px] text-muted">
                        {k.santri} santri
                        {k.fotoGagal > 0 && (
                          <span className="text-red-500">
                            {" "}
                            · {k.fotoGagal} perlu perbaikan
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <Avatars names={k.musyrifah} />
                </div>
                <ProgressCell done={k.terverifikasi} total={k.santri} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Avatars({ names }: { names: string[] }) {
  if (!names.length) {
    return <span className="text-xs text-muted">Belum ditugaskan</span>;
  }
  return (
    <div className="flex -space-x-2">
      {names.map((n, i) => (
        <span
          key={`${n}-${i}`}
          title={n}
          className={`flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold text-white ring-2 ring-white ${
            AVATAR_COLORS[(n.length + i) % AVATAR_COLORS.length]
          }`}
        >
          {initials(n)}
        </span>
      ))}
    </div>
  );
}

function ProgressCell({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="min-w-[120px]">
      <p className="mb-1 text-sm font-bold text-teal-300">
        {pct}%
        <span className="ms-1 text-xs font-normal text-muted">
          ({done}/{total})
        </span>
      </p>
      <div className="h-[3px] w-full overflow-hidden rounded bg-line">
        <div
          className="h-full rounded bg-teal-300"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

const AKTIVITAS_STYLE: Record<
  AktivitasItem["jenis"],
  { icon: LucideIcon; color: string }
> = {
  verifikasi: { icon: BadgeCheck, color: "text-teal-300" },
  sync_gagal: { icon: CloudAlert, color: "text-red-500" },
  perbaikan: { icon: Wrench, color: "text-orange-400" },
  ajukan: { icon: Send, color: "text-indigo-500" },
  foto: { icon: Camera, color: "text-sky-500" },
  impor: { icon: FileUp, color: "text-ink" },
};

export function ActivityTimeline({
  data,
  perluTindakan,
}: {
  data: AktivitasItem[];
  perluTindakan: number;
}) {
  return (
    <div className="card">
      <h3 className="text-lg font-bold text-ink">Aktivitas & Tindak Lanjut</h3>
      <p className="mb-6 text-sm text-muted">
        <span className="font-bold text-red-500">{perluTindakan}</span> hal
        perlu ditindaklanjuti
      </p>
      {data.length === 0 ? (
        <p className="text-sm text-muted">Belum ada aktivitas terbaru.</p>
      ) : (
        <ol>
          {data.map((a, i) => {
            const { icon: Icon, color } = AKTIVITAS_STYLE[a.jenis];
            return (
              <li key={i} className="relative flex gap-4 pb-5 last:pb-0">
                {i < data.length - 1 && (
                  <span className="absolute top-6 bottom-0 left-[9px] w-px bg-line" />
                )}
                <Icon
                  size={19}
                  className={`relative shrink-0 bg-white ${color}`}
                  strokeWidth={2.2}
                />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-ink">{a.judul}</p>
                  <p className="text-xs font-bold text-muted">{a.waktu}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export function DashboardView({
  totals,
  rooms,
  aktivitas,
  canVerify,
  onOpenSantri,
  onOpenRoom,
  onOpenVerifikasi,
  onOpenPencarian,
  onOpenSinkron,
}: {
  totals: DashboardTotals;
  rooms: KamarRowData[];
  aktivitas: AktivitasItem[];
  canVerify: boolean;
  onOpenSantri: () => void;
  onOpenRoom: (kamarId: string) => void;
  onOpenVerifikasi: () => void;
  onOpenPencarian: () => void;
  onOpenSinkron?: () => void;
}) {
  const statusCounts: Record<StatusPendataan, number> = {
    belum_dimulai: totals.belum_dimulai,
    diproses: totals.diproses,
    menunggu_verifikasi: totals.menunggu_verifikasi,
    perlu_perbaikan: totals.perlu_perbaikan,
    terverifikasi: totals.terverifikasi,
  };

  const barData =
    rooms.length > 0
      ? rooms.map((r) => ({
          label: r.kode,
          nilai: r.santri,
        }))
      : [{ label: "Pondok", nilai: totals.santri }];

  const areaData =
    rooms.length > 0
      ? rooms.map((r) => ({
          label: r.kode,
          dicatat: r.santri,
          terverifikasi: r.terverifikasi,
        }))
      : [
          {
            label: "Total",
            dicatat: totals.santri - totals.belum_dimulai,
            terverifikasi: totals.terverifikasi,
          },
        ];

  const perluTindakan =
    totals.menunggu_verifikasi + totals.perlu_perbaikan;

  const verifiedPct =
    totals.santri > 0
      ? Math.round((totals.terverifikasi / totals.santri) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <Section className="sm:grid-cols-2 xl:grid-cols-4">
        <MiniStat
          title="Total Santri"
          amount={fmt(totals.santri)}
          delta={`${fmt(totals.santri - totals.belum_dimulai)} aktif`}
          icon={Users}
          onClick={onOpenSantri}
        />
        <MiniStat
          title="Terverifikasi"
          amount={fmt(totals.terverifikasi)}
          delta={`${verifiedPct}%`}
          icon={UserCheck}
          onClick={canVerify ? onOpenVerifikasi : onOpenSantri}
        />
        <MiniStat
          title="Total Pakaian"
          amount={fmt(totals.pakaian_aktif)}
          delta="aktif"
          icon={Shirt}
          onClick={onOpenPencarian}
        />
        <MiniStat
          title="Foto Tersimpan"
          amount={fmt(totals.foto_siap)}
          delta="R2 privat"
          icon={Camera}
          onClick={onOpenPencarian}
        />
      </Section>

      <Section className="lg:grid-cols-[1.8fr_1.2fr]">
        <ProgressHero
          verified={totals.terverifikasi}
          total={totals.santri}
          onOpenSantri={onOpenSantri}
        />
        <DriveSyncCard
          pending={totals.menunggu_verifikasi}
          failed={totals.perlu_perbaikan}
          synced={totals.foto_siap}
          statusText={`${fmt(totals.menunggu_verifikasi)} menunggu verifikasi · ${fmt(totals.foto_siap)} foto siap`}
          actionLabel={
            onOpenSinkron
              ? "Buka monitor sinkron"
              : canVerify
                ? "Buka verifikasi"
                : "Lihat daftar santri"
          }
          onAction={
            onOpenSinkron
              ? onOpenSinkron
              : canVerify
                ? onOpenVerifikasi
                : onOpenSantri
          }
        />
      </Section>

      <Section className="lg:grid-cols-[1.3fr_1.7fr]">
        <UploadActivity
          data={barData}
          counts={statusCounts}
          total={totals.santri}
          subtitle={`${fmt(totals.santri - totals.belum_dimulai)} dari ${fmt(totals.santri)} santri sudah mulai didata`}
        />
        <ProgressChart
          data={areaData}
          verifiedCount={totals.terverifikasi}
          totalCount={totals.santri}
        />
      </Section>

      <Section className="lg:grid-cols-[2fr_1fr]">
        <KamarTable data={rooms} onSelectRoom={onOpenRoom} />
        <ActivityTimeline data={aktivitas} perluTindakan={perluTindakan} />
      </Section>
    </div>
  );
}
