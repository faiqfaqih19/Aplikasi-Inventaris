// Uji tembus langsung ke PostgREST/RPC dengan JWT wali dan koordinator (tanpa Worker). Hanya loopback.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries((await readFile(path.join(root, ".dev.vars"), "utf8")).split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const { password } = JSON.parse(await readFile(path.join(root, ".local", "demo-credentials.json"), "utf8"));
assert.ok(["127.0.0.1", "localhost"].includes(new URL(env.SUPABASE_URL).hostname), "hanya loopback");
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, opts);

async function asRole(email) {
  const c = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, opts);
  const { error } = await c.auth.signInWithPassword({ email, password });
  assert.ifError(error);
  return c;
}

test("wali dan koordinator tidak menembus data lewat Supabase langsung", async (t) => {
  const email = `wali-sec-${Date.now()}@inventaris.test`;
  const made = await service.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { inventory_profile: { nama: "Wali Sec", role: "wali", actor_id: (await service.from("profiles").select("user_id").eq("role", "admin").limit(1).single()).data.user_id } } });
  assert.ifError(made.error);
  try {
    const clients = { wali: await asRole(email), koordinator: await asRole("koordinator@inventaris.test") };
    const adminTables = ["penugasan_kamar", "audit_log", "sync_jobs", "clothing_match_staging", "wali_qr_credentials", "wali_grants", "wali_rate_limits"];
    const reviewTables = ["kamar", "santri", "pakaian", "foto_pakaian", "verifikasi"];
    const strict = { wali: [...reviewTables, ...adminTables], koordinator: adminTables };
    await t.test("koordinator membaca review semua kamar tetapi tidak membaca profil staf lain", async () => {
      for (const table of reviewTables) {
        const expected = (await service.from(table).select("id", { count: "exact", head: true })).count;
        const { count, error } = await clients.koordinator.from(table).select("id", { count: "exact", head: true });
        assert.ifError(error);
        assert.equal(count, expected, `koordinator harus membaca semua baris ${table}`);
      }
      const { data } = await clients.koordinator.from("profiles").select("user_id");
      assert.equal(data.length, 1, "koordinator hanya membaca profil sendiri");
    });
    await t.test("koordinator tidak dapat mengubah inventaris atau log secara langsung", async () => {
      const read = async (table, cols = "id") => (await service.from(table).select(cols).limit(1).single()).data;
      const [student, clothing, photo, room, category] = await Promise.all([read("santri"), read("pakaian"), read("foto_pakaian"), read("kamar"), read("kategori_pakaian")]);
      const mutations = [
        clients.koordinator.from("pakaian").update({ warna: "ubah" }).eq("id", clothing.id).select("id"),
        clients.koordinator.from("pakaian").insert({ santri_id: student.id, kategori_id: category.id }).select("id"),
        clients.koordinator.from("pakaian").delete().eq("id", clothing.id).select("id"),
        clients.koordinator.from("foto_pakaian").update({ status_upload: "failed" }).eq("id", photo.id).select("id"),
        clients.koordinator.from("foto_pakaian").delete().eq("id", photo.id).select("id"),
        clients.koordinator.from("santri").update({ status_pendataan: "terverifikasi" }).eq("id", student.id).select("id"),
        clients.koordinator.from("santri").delete().eq("id", student.id).select("id"),
        clients.koordinator.from("kamar").delete().eq("id", room.id).select("id"),
        clients.koordinator.from("kategori_pakaian").update({ nama: "ubah" }).eq("id", category.id).select("id"),
        clients.koordinator.from("verifikasi").insert({ santri_id: student.id, verifier_id: null, status: "disetujui" }).select("id"),
        clients.koordinator.from("verifikasi").update({ catatan: "ubah" }).eq("santri_id", student.id).select("id"),
        clients.koordinator.from("audit_log").insert({ aksi: "insert", entity_type: "x", entity_id: "x" }).select("id"),
      ];
      for (const attempt of mutations) {
        const { error, data } = await attempt;
        assert.ok(error || !data?.length, "mutasi langsung koordinator tidak boleh berhasil");
      }
      assert.equal((await service.from("pakaian").select("id").eq("id", clothing.id).single()).data.id, clothing.id);
      assert.notEqual((await service.from("santri").select("nama").eq("id", student.id).single()).data.nama, "ubah");
    });
    for (const [role, client] of Object.entries(clients)) {
      await t.test(`${role}: tabel sensitif tidak terbaca`, async () => {
        for (const table of strict[role]) {
          const { data, error } = await client.from(table).select("*").limit(1);
          assert.ok(error || (data ?? []).length === 0, `${role} membaca ${table}`);
        }
      });
      await t.test(`${role}: tulis langsung ditolak`, async () => {
        const kamar = (await service.from("kamar").select("id").limit(1).single()).data.id;
        const attempts = [
          client.from("santri").insert({ kode: `X-${Date.now()}`, nama: "x", kelas: "x", kamar_id: kamar }),
          client.from("kamar").update({ nama: "diretas" }).eq("id", kamar),
          client.from("pakaian").insert({ santri_id: kamar, kategori_id: kamar }),
          client.from("kategori_pakaian").insert({ nama: `X-${Date.now()}` }),
          client.from("verifikasi").insert({ santri_id: kamar, status: "disetujui" }),
          client.from("profiles").update({ role: "admin" }).neq("user_id", "00000000-0000-0000-0000-000000000000"),
        ];
        for (const attempt of attempts) {
          const { error, count, data } = await attempt;
          assert.ok(error || !(data && data.length) , "tulis tidak boleh berhasil");
        }
        assert.equal((await service.from("kamar").select("nama").eq("id", kamar).single()).data.nama !== "diretas", true);
      });
    }
    await t.test("RPC sensitif tidak bisa dipanggil wali atau koordinator", async () => {
      const { error: waliVerify } = await clients.wali.rpc("verify_santri", { p_santri_id: "00000000-0000-4000-8000-000000000001", p_status: "disetujui" });
      assert.equal(waliVerify?.code, "42501");
      const calls = [
        ["submit_santri_verification", { p_santri_id: "00000000-0000-4000-8000-000000000001" }],
        ["clothing_match_stage", { p_santri_id: "00000000-0000-4000-8000-000000000001", p_r2_key: "x", p_size_bytes: 1, p_checksum: "0".repeat(64), p_warna_ai: null }],
        ["wali_issue_qr", { p_actor_id: "00000000-0000-4000-8000-000000000001", p_santri_id: "00000000-0000-4000-8000-000000000001", p_token_hash: "0".repeat(64) }],
        ["wali_scan", { p_token_hash: "0".repeat(64), p_grant_hash: "1".repeat(64), p_ttl_seconds: 600 }],
        ["wali_submit_pakaian", { p_wali_id: "00000000-0000-4000-8000-000000000001", p_grant_hash: "1".repeat(64), p_kategori_id: "00000000-0000-4000-8000-000000000001", p_request_id: "00000000-0000-4000-8000-000000000002", p_warna: null, p_motif: null, p_ciri: null }],
        ["wali_take_rate_slot", { p_key: "x", p_limit: 1, p_window_seconds: 60 }],
      ];
      for (const [role, client] of Object.entries(clients)) {
        for (const [name, args] of calls) {
          const { error } = await client.rpc(name, args);
          assert.ok(error, `${role} berhasil memanggil ${name}`);
          assert.ok(["42501", "PGRST202", "P0002", "28000"].includes(error.code) || /permission|denied|not found|Hanya/i.test(error.message), `${role}/${name}: ${error.code} ${error.message}`);
        }
      }
    });
    await t.test("koordinator hanya mendapat agregat lewat dashboard_progress", async () => {
      const { data, error } = await clients.koordinator.rpc("dashboard_progress");
      assert.ifError(error);
      assert.ok(Array.isArray(data.rooms));
      const text = JSON.stringify(data);
      assert.ok(!/"santri_id"|"nama":"[^"]*UJI-|kode_santri/.test(text));
      const { error: waliError } = await clients.wali.rpc("dashboard_progress");
      assert.ok(waliError, "wali tidak boleh memanggil dashboard_progress");
    });
  } finally {
    await service.auth.admin.deleteUser(made.data.user.id);
  }
});
