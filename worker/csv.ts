export type ImportRow = {
  line: number;
  kode: string;
  nama: string;
  kelas: string;
  kamar: string;
};

export type ImportIssue = { line: number; message: string };

const columns = ["kode", "nama", "kelas", "kamar"] as const;
const maxRows = 5_000;

export function readStudentCsv(input: string): { rows: ImportRow[]; errors: ImportIssue[] } {
  const csv = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const firstLine = csv.trimStart().split("\n", 1)[0];
  const separator = firstLine.includes(";") && !firstLine.includes(",") ? ";" : ",";
  const records: { line: number; cells: string[]; malformed: boolean }[] = [];
  let cells: string[] = [];
  let cell = "";
  let line = 1;
  let recordLine = 1;
  let quoted = false;
  let afterQuote = false;
  let malformed = false;

  for (let index = 0; index <= csv.length; index++) {
    const char = csv[index] ?? "\n";

    if (quoted && index === csv.length) {
      throw new Error(`Tanda kutip belum ditutup pada baris ${recordLine}.`);
    }
    if (quoted) {
      if (char === '"' && csv[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        cell += char;
        if (char === "\n") line++;
      }
      continue;
    }
    if (char === separator || char === "\n") {
      cells.push(cell.trim());
      cell = "";
      afterQuote = false;
      if (char === "\n") {
        if (cells.some(Boolean) || cells.length > 1 || malformed) {
          records.push({ line: recordLine, cells, malformed });
        }
        if (records.length > maxRows + 1) {
          throw new Error(`Maksimal ${maxRows.toLocaleString("id-ID")} baris data per impor.`);
        }
        cells = [];
        malformed = false;
        recordLine = ++line;
      }
    } else if (char === '"' && cell.trim() === "" && !afterQuote) {
      quoted = true;
      cell = "";
    } else if (afterQuote) {
      if (char !== " " && char !== "\t") malformed = true;
    } else {
      if (char === '"') malformed = true;
      cell += char;
    }
  }

  const header = records.shift();
  const keys = header?.cells.map((value) => value.toLowerCase());
  if (!keys || header?.malformed || keys.length !== columns.length || columns.some((key) => !keys.includes(key))) {
    throw new Error("Judul kolom CSV harus berisi kode, nama, kelas, dan kamar.");
  }
  if (!records.length) {
    throw new Error("CSV belum memuat data santri.");
  }

  const [kode, nama, kelas, kamar] = columns.map((column) => keys.indexOf(column));
  const rows: ImportRow[] = [];
  const errors: ImportIssue[] = [];
  for (const record of records) {
    if (record.malformed || record.cells.length !== keys.length) {
      errors.push({ line: record.line, message: "Format kolom CSV tidak sesuai." });
      continue;
    }
    rows.push({
      line: record.line,
      kode: record.cells[kode],
      nama: record.cells[nama],
      kelas: record.cells[kelas],
      kamar: record.cells[kamar],
    });
  }
  return { rows, errors };
}
