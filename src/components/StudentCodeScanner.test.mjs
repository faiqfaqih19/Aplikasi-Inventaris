import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { transformWithOxc } from "vite";

const scannerUrl = new URL("./StudentCodeScanner.tsx", import.meta.url);
const { code } = await transformWithOxc(readFileSync(scannerUrl, "utf8"), scannerUrl.pathname, {
  jsx: { runtime: "automatic" },
});
const hooks = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith("/StudentCodeScanner.css")) return { format: "module", source: "", shortCircuit: true };
    if (url === scannerUrl.href) return { format: "module", source: code, shortCircuit: true };
    return nextLoad(url, context);
  },
});
const { startStudentCodeScan } = await import(scannerUrl.href);
hooks.deregister();

function mockCamera(t, getUserMedia) {
  const previous = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  t.after(() => previous
    ? Object.defineProperty(navigator, "mediaDevices", previous)
    : Reflect.deleteProperty(navigator, "mediaDevices"));
}

test("menghentikan semua track yang tiba setelah pemindai ditutup", async (t) => {
  const camera = Promise.withResolvers();
  const getUserMedia = t.mock.fn(() => camera.promise);
  mockCamera(t, getUserMedia);
  const track1 = { stop: t.mock.fn() };
  const track2 = { stop: t.mock.fn() };
  const video = { srcObject: null, play: t.mock.fn() };
  const stop = startStudentCodeScan(video, {
    onReady: () => assert.fail("Kamera sudah ditutup"),
    onResult: () => assert.fail("Kamera sudah ditutup"),
    onError: () => assert.fail("Kamera sudah ditutup"),
  });

  stop();
  camera.resolve({ getTracks: () => [track1, track2] });
  await new Promise(setImmediate);

  assert.deepEqual(getUserMedia.mock.calls.map(({ arguments: args }) => args[0]), [
    { video: { facingMode: { ideal: "environment" } }, audio: false },
  ]);
  assert.equal(track1.stop.mock.callCount(), 1);
  assert.equal(track2.stop.mock.callCount(), 1);
  assert.equal(video.srcObject, null);
  assert.equal(video.play.mock.callCount(), 0);
});

function mockGlobal(t, key, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => previous
    ? Object.defineProperty(globalThis, key, previous)
    : Reflect.deleteProperty(globalThis, key));
}

function mockPreview(t, width = 320) {
  const track = new EventTarget();
  track.stop = t.mock.fn();
  const stream = { getTracks: () => [track] };
  mockCamera(t, async () => stream);
  return { track, video: { srcObject: null, play: async () => {}, readyState: 2, videoWidth: width, videoHeight: width } };
}

test("membaca QR sintetis dengan dekoder lokal dan melepas kamera sebelum melaporkan hasil", { timeout: 3000 }, async (t) => {
  const raw = "SYNTHETIC-42";
  // Matriks QR versi 1 level M, dihasilkan dengan Python qrcode.
  const matrix = `111111101110001111111
100000101011101000001
101110101111001011101
101110100110101011101
101110101111101011101
100000100110001000001
111111101010101111111
000000000000000000000
100111111111010010111
111100001101111110000
000110100011100101110
010001000110111110100
101011101101111010111
000000001100111000101
111111101101010010100
100000101110001001000
101110101100001111111
101110101010111111100
101110100001110011011
100000100111100101010
111111101110110100010`.split("\n");
  const block = 8;
  const size = (matrix.length + 8) * block;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (matrix[Math.floor(y / block) - 4]?.[Math.floor(x / block) - 4] === "1") {
        const pixel = (y * size + x) * 4;
        data.fill(0, pixel, pixel + 3);
      }
    }
  }
  mockGlobal(t, "BarcodeDetector", undefined);
  const { track, video } = mockPreview(t, size);
  const canvas = { getContext: () => ({ drawImage: t.mock.fn(), getImageData: () => ({ data }) }) };
  mockGlobal(t, "document", { createElement: () => canvas });
  const result = await new Promise((resolve, reject) => {
    t.after(startStudentCodeScan(video, {
      onReady: () => {},
      onResult: (value) => resolve({ value, stopped: track.stop.mock.callCount(), src: video.srcObject }),
      onError: reject,
    }));
  });
  assert.deepEqual(result, { value: raw, stopped: 1, src: null });
  assert.equal(canvas.width, size);
});

test("memakai pemindai bawaan untuk QR dan barcode yang didukung", { timeout: 3000 }, async (t) => {
  const detect = t.mock.fn(async () => [{ rawValue: "  SYNTHETIC-42  " }]);
  const construct = t.mock.fn();
  mockGlobal(t, "BarcodeDetector", class {
    static async getSupportedFormats() { return ["qr_code", "code_128", "ean_13", "unknown"]; }
    constructor(options) { construct(options); }
    detect = detect;
  });
  const { track, video } = mockPreview(t);
  const value = await new Promise((resolve, reject) => {
    t.after(startStudentCodeScan(video, { onReady: () => {}, onResult: resolve, onError: reject }));
  });
  assert.equal(value, "  SYNTHETIC-42  ");
  assert.deepEqual(construct.mock.calls[0].arguments, [{ formats: ["qr_code", "code_128", "ean_13"] }]);
  assert.equal(detect.mock.callCount(), 1);
  assert.equal(track.stop.mock.callCount(), 1);
});

test("mengabaikan hasil deteksi yang tiba setelah kamera dihentikan", { timeout: 3000 }, async (t) => {
  const detection = Promise.withResolvers();
  const detecting = Promise.withResolvers();
  mockGlobal(t, "BarcodeDetector", class {
    static async getSupportedFormats() { return ["qr_code"]; }
    detect() { detecting.resolve(); return detection.promise; }
  });
  const { track, video } = mockPreview(t);
  const onResult = t.mock.fn();
  const stop = startStudentCodeScan(video, { onReady: () => {}, onResult, onError: assert.fail });
  t.after(stop);
  await detecting.promise;
  stop();
  detection.resolve([{ rawValue: "SYNTHETIC-LATE" }]);
  await new Promise(setImmediate);
  assert.equal(onResult.mock.callCount(), 0);
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(video.srcObject, null);
});
