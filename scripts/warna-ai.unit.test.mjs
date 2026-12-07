#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import { analyzeWarna, normalizeWarna, shrinkForAi, warnaAiModel } from "../worker/warna-ai.ts";

test("normalizeWarna hanya menerima satu kata warna Indonesia yang dikenal", () => {
  assert.equal(normalizeWarna("Biru"), "Biru");
  assert.equal(normalizeWarna(" biru.\n"), "Biru");
  assert.equal(normalizeWarna("Blue"), "Biru");
  assert.equal(normalizeWarna("Abu-abu"), "Abu-abu");
  assert.equal(normalizeWarna("Cokelat"), "Coklat");
  assert.equal(normalizeWarna("Oranye"), "Jingga");
  assert.equal(normalizeWarna("Abu abu"), "Abu-abu");
  assert.equal(normalizeWarna("Coklat muda"), null);
  assert.equal(normalizeWarna("Ungu tua dan biru"), null);
  assert.equal(normalizeWarna("Tidak tahu"), null);
  assert.equal(normalizeWarna(""), null);
  assert.equal(normalizeWarna(null), null);
});

test("analyzeWarna mengirim salinan sebagai data URI dan membaca jawaban satu kata", async () => {
  let call = null;
  const ai = {
    async run(model, input) {
      call = { model, input };
      return { choices: [{ message: { content: "Merah" } }] };
    },
  };
  const warna = await analyzeWarna(ai, new Uint8Array([82, 73, 70, 70]));
  assert.equal(warna, "Merah");
  assert.equal(call.model, warnaAiModel);
  assert.equal(call.input.max_tokens, 16);
  const url = call.input.messages[0].content[1].image_url.url;
  assert.match(url, /^data:image\/webp;base64,UklGRg==$/);
});

test("analyzeWarna mengembalikan null untuk jawaban di luar daftar warna", async () => {
  const ai = { async run() { return { choices: [{ message: { content: "Saya tidak yakin." } }] }; } };
  assert.equal(await analyzeWarna(ai, new Uint8Array([1])), null);
});

test("shrinkForAi memperkecil ke lebar 512 dan keluaran WebP", async () => {
  let seen = null;
  const images = {
    input() {
      return {
        transform(t) {
          seen = { t };
          return { async output(o) { seen.o = o; return { response: () => new Response(new Uint8Array([9, 9])) }; } };
        },
      };
    },
  };
  const out = await shrinkForAi(images, new Uint8Array([1, 2, 3]));
  assert.deepEqual(seen.t, { width: 512, height: 512, fit: "scale-down" });
  assert.deepEqual(seen.o, { format: "image/webp", quality: 70 });
  assert.deepEqual([...out], [9, 9]);
});
