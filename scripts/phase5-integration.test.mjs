#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = await readEnv(path.join(root, ".dev.vars"));
const fixtures = JSON.parse(await readFile(path.join(root, ".local", "demo-credentials.json"), "utf8"));
const supabaseUrl = env.SUPABASE_URL;
const anonKey = env.SUPABASE_PUBLISHABLE_KEY;
const workerUrl = process.env.INVENTARIS_WORKER_URL ?? "http://127.0.0.1:5173";

for (const url of [supabaseUrl, workerUrl]) {
  assert.ok(["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname), "Integration tests are restricted to loopback URLs.");
}

const users = ["admin@inventaris.test", "koordinator@inventaris.test", "musyrifah01@inventaris.test"];
const tokens = new Map();

const sampleWebp = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x20, 0x0e, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x9d,
  0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x02, 0x00, 0x34, 0x25,
]);

test("Phase 5 Google Drive sync queue, authorization, and idempotent retry", async (t) => {
  for (const email of users) {
    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await authClient.auth.signInWithPassword({ email, password: fixtures.password });
    assert.ifError(error);
    tokens.set(email, data.session.access_token);
  }

  const rooms = (await request("GET", "/api/kamar", "admin@inventaris.test")).body.data;
  const students = (await request("GET", "/api/santri", "admin@inventaris.test")).body.data;
  const categories = (await request("GET", "/api/kategori", "admin@inventaris.test")).body.data;

  const k01 = rooms.find((r) => r.kode === "K01");
  const santriK01 = students.find((s) => s.kamar_id === k01.id);
  const category = categories.find((c) => c.aktif);
  assert.ok(k01 && santriK01 && category);

  let createdPhotoId = null;
  let createdSyncJob = null;

  await t.test("upload foto valid dan complete membentuk sync_jobs tanpa gagal meski kredensial Drive belum diisi", async () => {
    const itemRes = await request("POST", "/api/pakaian", "musyrifah01@inventaris.test", {
      santri_id: santriK01.id,
      kategori_id: category.id,
      warna: "Biru Dongker",
      motif: "Polos",
      ciri_khusus: "Uji sync queue Fase 5",
    });
    assert.equal(itemRes.status, 201);
    const clothingId = itemRes.body.data.id;

    const initRes = await request("POST", "/api/uploads/init", "musyrifah01@inventaris.test", {
      pakaian_id: clothingId,
      mime_type: "image/webp",
      size_bytes: sampleWebp.byteLength,
    });
    assert.equal(initRes.status, 201);
    createdPhotoId = initRes.body.data.id;

    const putRes = await fetch(`${workerUrl}/api/uploads/${createdPhotoId}/file`, {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        Authorization: `Bearer ${tokens.get("musyrifah01@inventaris.test")}`,
      },
      body: sampleWebp,
    });
    assert.equal(putRes.status, 200);

    const completeRes = await request("POST", `/api/uploads/${createdPhotoId}/complete`, "musyrifah01@inventaris.test", {});
    assert.equal(completeRes.status, 200);
    assert.equal(completeRes.body.data.status_upload, "ready");

    const syncListRes = await request("GET", "/api/sync-jobs", "admin@inventaris.test");
    assert.equal(syncListRes.status, 200);
    const jobs = extractSyncJobs(syncListRes.body);
    const matchingJobs = jobs.filter((job) => job.foto_id === createdPhotoId);
    assert.equal(matchingJobs.length, 1, "Harus terbentuk tepat 1 baris sync_jobs untuk foto_id yang selesai diunggah");

    createdSyncJob = matchingJobs[0];
    assert.ok(createdSyncJob.id, "sync_job harus memiliki id");
    assert.ok(
      ["pending", "processing", "succeeded", "failed"].includes(createdSyncJob.state),
      `State sync_job tidak valid: ${createdSyncJob.state}`,
    );
  });

  await t.test("otorisasi GET /api/sync-jobs dan POST /api/sync-jobs/:id/retry hanya untuk admin", async () => {
    assert.ok(createdSyncJob?.id, "sync_job harus tersedia dari tahap sebelumnya");

    // Tanpa token -> 401
    const unauthList = await fetch(`${workerUrl}/api/sync-jobs`);
    assert.equal(unauthList.status, 401);

    const unauthRetry = await fetch(`${workerUrl}/api/sync-jobs/${createdSyncJob.id}/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(unauthRetry.status, 401);

    // Koordinator dan Musyrifah -> 403
    for (const email of ["koordinator@inventaris.test", "musyrifah01@inventaris.test"]) {
      const deniedList = await request("GET", "/api/sync-jobs", email);
      assert.equal(deniedList.status, 403, `${email} harus ditolak 403 untuk GET /api/sync-jobs`);

      const deniedRetry = await request("POST", `/api/sync-jobs/${createdSyncJob.id}/retry`, email, {});
      assert.equal(deniedRetry.status, 403, `${email} harus ditolak 403 untuk POST /api/sync-jobs/:id/retry`);
    }

    // Admin -> 200
    const adminList = await request("GET", "/api/sync-jobs", "admin@inventaris.test");
    assert.equal(adminList.status, 200);

    const adminRetry = await request("POST", `/api/sync-jobs/${createdSyncJob.id}/retry`, "admin@inventaris.test", {});
    assert.equal(adminRetry.status, 200);
  });

  await t.test("POST /api/sync-jobs/:id/retry dan POST /api/sync-jobs/retry-failed aman dan idempotent", async () => {
    assert.ok(createdPhotoId && createdSyncJob?.id);

    const retry1 = await request("POST", `/api/sync-jobs/${createdSyncJob.id}/retry`, "admin@inventaris.test", {});
    assert.equal(retry1.status, 200);

    const retry2 = await request("POST", `/api/sync-jobs/${createdSyncJob.id}/retry`, "admin@inventaris.test", {});
    assert.equal(retry2.status, 200);

    const retryFailed1 = await request("POST", "/api/sync-jobs/retry-failed", "admin@inventaris.test", {});
    assert.equal(retryFailed1.status, 200);

    const retryFailed2 = await request("POST", "/api/sync-jobs/retry-failed", "admin@inventaris.test", {});
    assert.equal(retryFailed2.status, 200);

    const syncListAfter = await request("GET", "/api/sync-jobs", "admin@inventaris.test");
    assert.equal(syncListAfter.status, 200);
    const jobsAfter = extractSyncJobs(syncListAfter.body);
    const matchingJobsAfter = jobsAfter.filter((job) => job.foto_id === createdPhotoId);
    assert.equal(
      matchingJobsAfter.length,
      1,
      "Retry dan retry-failed tidak boleh membuat duplikat sync_jobs untuk foto_id yang sama",
    );
    assert.equal(matchingJobsAfter[0].id, createdSyncJob.id);
  });
});

function extractSyncJobs(body) {
  const data = body?.data;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.jobs)) return data.jobs;
  if (Array.isArray(data?.items)) return data.items;
  return [];
}

async function request(method, route, email, body) {
  const headers = { "Content-Type": "application/json" };
  if (email) {
    headers.Authorization = `Bearer ${tokens.get(email)}`;
  }
  const response = await fetch(`${workerUrl}${route}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

async function readEnv(filePath) {
  const out = {};
  for (const line of (await readFile(filePath, "utf8")).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}
