#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
const { deleteDriveFile } = await vite.ssrLoadModule("/worker/phase-five.ts");
test.after(() => vite.close());

const env = {
  GOOGLE_DRIVE_CLIENT_ID: "x",
  GOOGLE_DRIVE_CLIENT_SECRET: "x",
  GOOGLE_DRIVE_REFRESH_TOKEN: "x",
  GOOGLE_DRIVE_ROOT_FOLDER_ID: "x",
};

function stubFetch(handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? "GET" });
    if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "t" }), { status: 200 });
    return handler(String(url), init);
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}

test("deleteDriveFile does nothing without a drive file id", async () => {
  const s = stubFetch(() => new Response("", { status: 200 }));
  try {
    await deleteDriveFile(env, null);
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("deleteDriveFile sends DELETE for the file id", async () => {
  const s = stubFetch(() => new Response("", { status: 200 }));
  try {
    await deleteDriveFile(env, "abc123");
    const del = s.calls.find((c) => c.method === "DELETE");
    assert.ok(del, "DELETE not sent");
    assert.match(del.url, /files\/abc123\?supportsAllDrives=true$/);
  } finally {
    s.restore();
  }
});

test("deleteDriveFile treats 404 as already gone", async () => {
  const s = stubFetch(() => new Response("", { status: 404 }));
  try {
    await deleteDriveFile(env, "gone");
  } finally {
    s.restore();
  }
});

test("deleteDriveFile throws on other failures so caller can log", async () => {
  const s = stubFetch(() => new Response("", { status: 500 }));
  try {
    await assert.rejects(deleteDriveFile(env, "bad"), /HTTP 500/);
  } finally {
    s.restore();
  }
});
