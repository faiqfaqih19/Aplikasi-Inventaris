import { useMemo, useState } from "react";
import { Check, Copy, Printer, QrCode } from "lucide-react";

/**
 * Lightweight, dependency-free ISO/IEC 18004 QR Code encoder (Byte mode, EC Level M, Versions 1-10).
 */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

type VersionSpec = {
  version: number;
  totalDataBytes: number;
  ecPerBlock: number;
  blocks: [number, number][]; // [count, dataBytesPerBlock]
  alignment: number[];
};

// Error Correction Level M specifications for Versions 1-10
const VERSION_SPECS: VersionSpec[] = [
  { version: 1, totalDataBytes: 16, ecPerBlock: 10, blocks: [[1, 16]], alignment: [] },
  { version: 2, totalDataBytes: 28, ecPerBlock: 16, blocks: [[1, 28]], alignment: [6, 18] },
  { version: 3, totalDataBytes: 44, ecPerBlock: 26, blocks: [[1, 44]], alignment: [6, 22] },
  { version: 4, totalDataBytes: 64, ecPerBlock: 18, blocks: [[2, 32]], alignment: [6, 26] },
  { version: 5, totalDataBytes: 86, ecPerBlock: 24, blocks: [[2, 43]], alignment: [6, 30] },
  { version: 6, totalDataBytes: 108, ecPerBlock: 16, blocks: [[4, 27]], alignment: [6, 34] },
  { version: 7, totalDataBytes: 124, ecPerBlock: 18, blocks: [[4, 31]], alignment: [6, 22, 38] },
  { version: 8, totalDataBytes: 154, ecPerBlock: 22, blocks: [[2, 38], [2, 39]], alignment: [6, 24, 42] },
  { version: 9, totalDataBytes: 182, ecPerBlock: 22, blocks: [[3, 36], [2, 37]], alignment: [6, 26, 46] },
  { version: 10, totalDataBytes: 216, ecPerBlock: 26, blocks: [[4, 43], [1, 44]], alignment: [6, 28, 50] },
];

function computeFormatBits(mask: number): number {
  // EC Level M = 0b00
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  const gen = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= gen << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const gen = 0b1111100100101;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= gen << (i - 12);
  }
  return (version << 12) | rem;
}

function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSION_SPECS.find((s) => {
    const headerBits = s.version >= 10 ? 20 : 12;
    return s.totalDataBytes * 8 >= headerBits + bytes.length * 8;
  });
  if (!spec) {
    throw new Error("Teks terlalu panjang untuk QR Code.");
  }

  // Build data bit stream
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = spec.totalDataBytes * 8;
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  pushBits(0, terminatorLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCodewords = new Uint8Array(spec.totalDataBytes);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
    dataCodewords[i] = byte;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.totalDataBytes; i++, p++) {
    dataCodewords[i] = padBytes[p % 2];
  }

  // Split into blocks & compute EC
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const [count, len] of spec.blocks) {
    for (let i = 0; i < count; i++) {
      const block = dataCodewords.slice(offset, offset + len);
      dataBlocks.push(block);
      ecBlocks.push(rsComputeEc(block, spec.ecPerBlock));
      offset += len;
    }
  }

  // Interleave data + EC codewords
  const allCodewords: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) allCodewords.push(block[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const block of ecBlocks) {
      allCodewords.push(block[i]);
    }
  }

  // Initialize matrix
  const size = spec.version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunc = (r: number, c: number, val: boolean) => {
    modules[r][c] = val;
    isFunction[r][c] = true;
  };

  // Finder patterns + separators
  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (onBorder || inInner));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const bit = i % 2 === 0;
    setFunc(6, i, bit);
    setFunc(i, 6, bit);
  }

  // Alignment patterns
  const alignCoords = spec.alignment;
  for (const r0 of alignCoords) {
    for (const c0 of alignCoords) {
      if (isFunction[r0][c0]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const val = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFunc(r0 + dr, c0 + dc, val);
        }
      }
    }
  }

  // Dark module & reserve format info
  setFunc(size - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    if (!isFunction[8][i]) setFunc(8, i, false);
    if (!isFunction[i][8]) setFunc(i, 8, false);
  }
  for (let i = size - 8; i < size; i++) {
    if (!isFunction[8][i]) setFunc(8, i, false);
    if (!isFunction[i][8]) setFunc(i, 8, false);
  }

  // Version info (v >= 7)
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in zig-zag
  const allBits: number[] = [];
  for (const cw of allCodewords) {
    for (let b = 7; b >= 0; b--) allBits.push((cw >> b) & 1);
  }
  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunction[row][col] && bitIdx < allBits.length) {
          modules[row][col] = allBits[bitIdx++] === 1;
        }
      }
    }
  }

  // Evaluate best mask (0..7)
  const maskFns: ((r: number, c: number) => boolean)[] = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  const applyFormat = (grid: boolean[][], mask: number) => {
    const fBits = computeFormatBits(mask);
    for (let i = 0; i <= 5; i++) grid[8][i] = ((fBits >> i) & 1) === 1;
    grid[8][7] = ((fBits >> 6) & 1) === 1;
    grid[8][8] = ((fBits >> 7) & 1) === 1;
    grid[7][8] = ((fBits >> 8) & 1) === 1;
    for (let i = 9; i < 15; i++) grid[14 - i][8] = ((fBits >> i) & 1) === 1;

    for (let i = 0; i < 8; i++) grid[size - 1 - i][8] = ((fBits >> i) & 1) === 1;
    for (let i = 8; i < 15; i++) grid[8][size - 15 + i] = ((fBits >> i) & 1) === 1;
  };

  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestGrid = modules;

  for (let m = 0; m < 8; m++) {
    const fn = maskFns[m];
    const grid = modules.map((row, r) =>
      row.map((val, c) => (isFunction[r][c] ? val : fn(r, c) ? !val : val)),
    );
    applyFormat(grid, m);

    let penalty = 0;
    // Rule 1: consecutive same-color modules
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (grid[r][c] === grid[r][c - 1]) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          run = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (grid[r][c] === grid[r - 1][c]) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          run = 1;
        }
      }
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = grid[r][c];
        if (grid[r][c + 1] === v && grid[r + 1][c] === v && grid[r + 1][c + 1] === v) {
          penalty += 3;
        }
      }
    }
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = m;
      bestGrid = grid;
    }
  }

  void bestMask;
  return bestGrid;
}

export type QrBadgeProps = {
  value: string;
  kode?: string;
  nama?: string;
  kelas?: string;
  kamar?: string;
  size?: number;
};

export function QrBadge({
  value,
  kode,
  nama,
  kelas,
  kamar,
  size = 168,
}: QrBadgeProps) {
  const [copied, setCopied] = useState(false);

  const { matrix, error } = useMemo(() => {
    try {
      return { matrix: encodeQrMatrix(value), error: "" };
    } catch (e) {
      return {
        matrix: [] as boolean[][],
        error: e instanceof Error ? e.message : "QR Code gagal dibuat.",
      };
    }
  }, [value]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const quiet = 2;
  const dim = matrix.length + quiet * 2;

  return (
    <div className="qr-badge-card qr-print-card flex flex-col gap-4 rounded-card border border-line bg-white p-5 shadow-card sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
        <div className="flex shrink-0 items-center justify-center rounded-box border border-line bg-white p-2.5">
          {error ? (
            <div
              className="flex items-center justify-center text-center text-xs text-red-600"
              style={{ width: size, height: size }}
            >
              {error}
            </div>
          ) : (
            <svg
              width={size}
              height={size}
              viewBox={`0 0 ${dim} ${dim}`}
              role="img"
              aria-label={`QR Code identitas ${nama || kode || value}`}
              shapeRendering="crispEdges"
            >
              <rect width={dim} height={dim} fill="#ffffff" />
              {matrix.map((row, r) =>
                row.map((dark, c) =>
                  dark ? (
                    <rect
                      key={`${r}-${c}`}
                      x={c + quiet}
                      y={r + quiet}
                      width={1}
                      height={1}
                      fill="#1a202c"
                    />
                  ) : null,
                ),
              )}
            </svg>
          )}
        </div>

        <div className="space-y-1.5 text-center sm:text-left">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-teal-300/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-teal-400">
            <QrCode size={12} />
            Kartu Identitas Santri
          </div>
          {nama && <h3 className="text-base font-bold text-ink">{nama}</h3>}
          <dl className="grid grid-cols-1 gap-1 text-xs text-subtle sm:grid-cols-2 sm:gap-x-4">
            {kode && (
              <div>
                <dt className="inline font-semibold text-ink">Kode: </dt>
                <dd className="inline">{kode}</dd>
              </div>
            )}
            {kelas && (
              <div>
                <dt className="inline font-semibold text-ink">Kelas: </dt>
                <dd className="inline">{kelas}</dd>
              </div>
            )}
            {kamar && (
              <div className="sm:col-span-2">
                <dt className="inline font-semibold text-ink">Kamar: </dt>
                <dd className="inline">{kamar}</dd>
              </div>
            )}
          </dl>
          <p className="max-w-xs break-all text-[11px] text-muted">{value}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 sm:flex-col sm:items-stretch print:hidden">
        <button
          type="button"
          className="button secondary inline-flex items-center justify-center gap-1.5"
          onClick={() => void handleCopy()}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          <span>{copied ? "Tautan tersalin" : "Salin tautan"}</span>
        </button>
        <button
          type="button"
          className="button primary inline-flex items-center justify-center gap-1.5"
          onClick={() => window.print()}
        >
          <Printer size={14} />
          <span>Cetak kartu</span>
        </button>
      </div>
    </div>
  );
}
