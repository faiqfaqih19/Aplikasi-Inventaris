#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";

const ADMIN = "admin@inventaris.test";
const KOORD = "koordinator@inventaris.test";
const M1 = "musyrifah01@inventaris.test";
const M2 = "musyrifah02@inventaris.test";
const OVERVIEW = "/api/database/overview";
const DATASETS = ["santri", "matriks", "pakaian", "anomali"];
const detail = (id) => `/api/database/santri/${id}/detail`;
const csv = (dataset) => `/api/database/export?dataset=${dataset}`;

function loopback(value) {
  const url = new URL(value);
  assert.ok(
    url.hostname === "127.0.0.1" && ["http:", "https:"].includes(url.protocol),
    "Tes integrasi hanya mengizinkan HTTP(S) ke 127.0.0.1",
  );
  return url;
}

function localFetch(input, options) {
  const url = loopback(input instanceof Request ? input.url : input);
  return fetch(input instanceof Request ? input : url, { ...options, redirect: "error" });
}

async function readEnv() {
  const content = await readFile(new URL("../.dev.vars", import.meta.url), "utf8");
  return Object.fromEntries(content.split(/\r?\n/).flatMap((line) => {
    const text = line.trim();
    const eq = text.indexOf("=");
    return eq > 0 && !text.startsWith("#")
      ? [[text.slice(0, eq).trim(), text.slice(eq + 1).trim()]]
      : [];
  }));
}

test("Fase 7: API penjelajah database dan cakupan akses", async (t) => {
  const workerUrl = loopback(process.env.INVENTARIS_WORKER_URL ?? "http://127.0.0.1:5173");
  const tokens = new Map();

  function request(route, email) {
    const headers = new Headers();
    if (email) {
      assert.ok(tokens.has(email), `Token fixture tidak tersedia: ${email}`);
      headers.set("Authorization", `Bearer ${tokens.get(email)}`);
    }
    return localFetch(new URL(route, workerUrl), { headers });
  }

  async function readData(route, email) {
    const response = await request(route, email);
    assert.equal(response.status, 200, `${email}: GET ${route}`);
    return (await response.json()).data;
  }

  await t.test("overview, detail, dan ekspor tanpa token ditolak 401", async () => {
    for (const route of [OVERVIEW, detail("00000000-0000-4000-8000-000000000001"), csv("santri")]) {
      assert.equal((await request(route)).status, 401, route);
    }
  });

  const env = await readEnv();
  const supabaseUrl = loopback(env.SUPABASE_URL);
  const { password } = JSON.parse(await readFile(new URL("../.local/demo-credentials.json", import.meta.url), "utf8"));
  for (const email of [ADMIN, KOORD, M1, M2]) {
    const client = createClient(supabaseUrl.href, env.SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: localFetch },
    });
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    assert.ok(!error && data.session?.access_token, `Gagal login fixture ${email}: ${error?.message ?? "token tidak tersedia"}`);
    tokens.set(email, data.session.access_token);
  }

  const [admin, musyrifah] = await Promise.all(
    [ADMIN, M1].map((email) => readData(OVERVIEW, email)),
  );
  const k01 = admin.kamar.find((room) => room.kode === "K01");
  const k02 = admin.kamar.find((room) => room.kode === "K02");
  assert.ok(k01 && k02, "Fixture kamar K01 dan K02 harus tersedia");
  const santriK01 = admin.santri.find((student) => student.kamar_id === k01.id);
  const santriK02 = admin.santri.find((student) => student.kamar_id === k02.id);
  assert.ok(santriK01 && santriK02?.kode, "Fixture santri di K01 dan K02 harus tersedia");

  await t.test("koordinator membaca kedua kamar tanpa data admin", async () => {
    const overview = await readData(OVERVIEW, KOORD);
    assert.equal(overview.role, "koordinator");
    assert.equal(overview.admin_extra, undefined);
    assert.ok(!overview.tables_meta.some(({ table }) => ["profiles", "penugasan_kamar", "audit_log", "sync_jobs"].includes(table)));
    for (const room of [k01, k02]) assert.ok(overview.kamar.some(({ id }) => id === room.id));
    assert.equal((await request(detail(santriK02.id), KOORD)).status, 200);
    const exported = await request(csv("santri"), KOORD);
    assert.equal(exported.status, 200);
  });

  await t.test("admin melihat K01 dan K02; admin_extra hanya untuk admin", () => {
    assert.equal(admin.role, "admin");
    assert.equal(musyrifah.role, "musyrifah");
    for (const overview of [admin]) {
      for (const room of [k01, k02]) {
        assert.ok(overview.kamar.some(({ id }) => id === room.id), `${overview.role}: kamar ${room.kode} hilang`);
      }
    }
    assert.ok(admin.admin_extra && typeof admin.admin_extra === "object");
    assert.equal(musyrifah.admin_extra, undefined);
  });

  await t.test("overview musyrifah01 hanya berisi kamar dan santri K01", () => {
    assert.deepEqual(musyrifah.kamar.map(({ kode }) => kode), ["K01"]);
    assert.ok(musyrifah.santri.some(({ id }) => id === santriK01.id));
    assert.ok(musyrifah.santri.every(({ kamar_id, kamar_kode }) => kamar_id === k01.id && kamar_kode === "K01"));
  });

  await t.test("detail santri mengikuti cakupan kamar", async () => {
    for (const email of [ADMIN, M1]) {
      const data = await readData(detail(santriK01.id), email);
      assert.equal(data.santri.id, santriK01.id);
    }
    const allowedK02 = await readData(detail(santriK02.id), M2);
    assert.equal(allowedK02.santri.id, santriK02.id);
    const blocked = await request(detail(santriK02.id), M1);
    assert.ok([403, 404].includes(blocked.status), `musyrifah01: detail K02 harus 403/404, menerima ${blocked.status}`);
  });

  for (const dataset of DATASETS) {
    await t.test(`ekspor ${dataset}: CSV untuk admin dan musyrifah; tidak bocor santri K02 ke musyrifah01`, async () => {
      for (const email of [ADMIN, M1]) {
        const response = await request(csv(dataset), email);
        assert.equal(response.status, 200, `${email}: ${dataset}`);
        assert.match(response.headers.get("content-type") ?? "", /^text\/csv(?:\s*;|\s*$)/i);
        const content = await response.text();
        assert.ok(content.trim(), `${email}: CSV ${dataset} kosong, minimal harus ada header`);
        if (email === M1) {
          assert.ok(!content.includes(santriK02.kode), `${dataset}: kode santri K02 bocor`);
        } else if (dataset === "santri") {
          assert.ok(content.includes(santriK02.kode), `${email}: kode santri K02 tidak ada di ekspor santri`);
        }
      }
    });
  }

  await t.test("dataset dan UUID tidak valid ditolak 400", async () => {
    assert.equal((await request(csv("salah"), ADMIN)).status, 400);
    assert.equal((await request(detail("uuid-rusak"), ADMIN)).status, 400);
  });
});
