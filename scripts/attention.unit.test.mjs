import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'silent' });
after(() => vite.close());
const { buildAttention } = await vite.ssrLoadModule('/worker/attention.ts');
const day = 86400000;
const start = Date.parse('2026-12-31T00:00:00+07:00');
const iso = time => new Date(time).toISOString();
const student = id => ({ id, nama: id, kode: id, kamar_id: 'A', updated_at: iso(start-day), status_pendataan: 'belum_dimulai' });
const report = (offset, input = {}) => buildAttention({ santri: [], pakaian: [], qr: new Set(), ...input }, new Date(start + offset));
const item = (data, code) => data.items.find(row => row.kode === code);

const { summarizePhotoQueue } = await vite.ssrLoadModule('/worker/phase-two.ts');
for (const [age, count] of [[599999, 0], [600000, 0], [600001, 1]]) {
  test(`pending ${age} ms konsisten pada antrean dan kedua peringatan`, () => {
    const now = start + 4 * day;
    const pakaian = [clothing('A', [{ status_upload: 'pending', created_at: iso(now - age) }])];
    const data = report(now - start, { santri: [student('A')], pakaian });
    assert.deepEqual([summarizePhotoQueue(pakaian, now).length, item(data, 'foto_bermasalah').jumlah,
      item(data, 'belum_difoto_lama').jumlah], [count, count, count]);
  });
}

test('fase, kalender WIB, dan prioritas H-7', () => {
  for (const [offset, days] of [[-60000, 1], [0, 0], [2*day, -2], [-7*day, 7], [-8*day, 8]]) {
    const data = report(offset);
    assert.equal(data.hari_ke_masuk, days);
    assert.equal(data.fase, days > 0 ? 'sebelum_masuk' : 'setelah_masuk');
    assert.equal(item(data, 'wali_belum_mengisi').tingkat, days <= 7 ? 'tinggi' : 'sedang');
    assert.equal(item(data, 'tanpa_qr_wali').tingkat, days > 0 ? 'tinggi' : 'sedang');
    assert.equal(Boolean(item(data, 'belum_difoto_lama')), days <= 0);
    assert.ok(data.items.every(row => row.jumlah === 0));
  }
});
const clothing = (id, fotos = [], created = start-day) => ({ santri_id: id, foto_pakaian: fotos, created_at: iso(created) });
test('tenggat dihitung sejak masuk atau pembuatan pakaian, mana yang lebih akhir', () => {
  const input = { santri: [student('A')], pakaian: [clothing('A'), clothing('A'), clothing('A', [], start+2*day)] };
  for (const offset of [2*day, 3*day, 4*day]) {
    const row = item(report(offset, input), 'belum_difoto_lama');
    assert.equal(row.jumlah, offset <= 3*day ? 0 : 1);
    if (row.jumlah) assert.equal(row.contoh[0].keterangan, '2 pakaian belum difoto');
  }
});
test('status foto, deduplikasi, batas contoh, dan prioritas', () => {
  const now = start+4*day;
  const santri = Array.from('ABCDEFGH', student);
  const pakaian = [];
  for (const [i, s] of santri.entries()) {
    s.kamar_id = i < 3 ? 'A' : 'B';
    const minutes = i === 0 ? 9 : 11;
    for (let j = 0; j <= i; j++) pakaian.push(clothing(s.id, [{ status_upload: 'pending', created_at: iso(now-minutes*60000) }]));
  }
  pakaian.push(clothing('A', [{status_upload: 'ready', created_at: iso(start)}]));
  const data = report(4*day, {santri, pakaian});
  for (const code of ['foto_bermasalah', 'belum_difoto_lama']) {
    const row = item(data, code);
    assert.equal(row.jumlah, 7);
    assert.deepEqual(row.contoh.map(x => x.santri_id), [...'HGFED']);
    assert.deepEqual(row.per_kamar, [{kamar_id:'B', jumlah:5}, {kamar_id:'A', jumlah:2}]);
  }
});
test('QR yang ada dikecualikan; verifikasi harus melewati tiga hari', () => {
  const santri = Array.from('ABC', student).map((s, i) => ({ ...s, status_pendataan: 'menunggu_verifikasi', updated_at: iso(start-(3+i)*day) }));
  const data = report(0, {santri, qr:new Set(['B','C'])});
  assert.equal(item(data,'tanpa_qr_wali').jumlah, 1);
  assert.deepEqual(item(data,'verifikasi_lama').contoh.map(x=>x.santri_id), ['C','B']);
  assert.equal(item(data,'verifikasi_lama').contoh[0].keterangan, 'Sudah 5 hari menunggu verifikasi');
});

test('QR lama T-0000 cukup untuk dipindai; hanya kode lain tanpa QR baru yang ditandai', () => {
  // Produksi: semua santri berkode T-0000 dan tidak punya QR baru. Mereka tetap dapat dipindai wali.
  const santri = [
    { ...student('lama'), kode: 'T-0847' },
    { ...student('salah-format'), kode: 'T-084' },
    { ...student('huruf'), kode: 'X-0847' },
    { ...student('baru'), kode: 'ABC' },
    { ...student('lama-ber-qr-baru'), kode: 'T-0001' },
  ];
  const data = report(-15 * day, { santri, qr: new Set(['baru', 'lama-ber-qr-baru']) });
  const row = item(data, 'tanpa_qr_wali');
  assert.deepEqual(row.contoh.map(x => x.santri_id).sort(), ['huruf', 'salah-format']);
  assert.equal(row.jumlah, 2);
  assert.equal(row.judul, 'Santri tidak dapat dipindai');
  // Seluruh santri berkode lama tanpa QR baru bukan masalah (alarm palsu 314 santri di produksi).
  const all = report(-15 * day, { santri: Array.from({ length: 300 }, (_, i) => ({ ...student(`s${i}`), kode: `T-${String(i).padStart(4, '0')}` })) });
  assert.equal(item(all, 'tanpa_qr_wali').jumlah, 0);
});
