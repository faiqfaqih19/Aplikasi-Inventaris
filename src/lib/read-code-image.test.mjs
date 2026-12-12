import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import { test } from "node:test";
import sharp from "sharp";
import { readCodeImage } from "./read-code-image.ts";

// Independent PNG fixture: Python qrcode, box_size=5, border=4, payload GALERI-QR-2026.
const qr = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAJEAAACRAQAAAADro2eOAAABFElEQVR4nO1WMW7DMAw8SgLsTe0LZKBDX9E43wrQwA485FtVXyI/IKi12UCSK5S0SzMWLDrkFklcTuSRBwrxEztzEwLuMfxVDbKImOxQRxGplXg78g2bBkJeOsAocJzK7/epZNRocRT444hvGNzC/CLmvs78ENQ4DADL+ZqHZ9Li2Imscx9AEdHgcOX3l8tYtdSbj34UkWNY1nmrMh8gycSzH1hxQiDZq8x5KwanJrdBTXPfAyvYCBm3KpobIDNyGJcWMQwqXoKiB8mpS5DJJjU9pOjRVudSNU3f3UcgL42q724avMOmWtETYdPzy+PhaVbk8C5k++FQz3q+i9frWyMPkBMAmbo0r/yg0rty3+Hwn/bTTxocd2BgFe+hAAAAAElFTkSuQmCC", "base64");
const png = (data = qr) => new File([data], "kode.png", { type: "image/png" });

// Replace only browser I/O: read real blob URL and PNG pixels, then call real jsQR.
function browser(t, detector) {
  const urls = [];
  let pixels;
  const canvas = { getContext: () => ({
    fillRect() {},
    drawImage: t.mock.fn((image) => { pixels = image.pixels; }),
    getImageData: () => pixels,
  }) };
  const globals = {
    BarcodeDetector: detector,
    document: { createElement: () => canvas },
    Image: class {
      async decode() {
        urls.push(this.src);
        const blob = resolveObjectURL(this.src);
        assert.ok(blob);
        const { data, info: { width, height } } = await sharp(Buffer.from(await blob.arrayBuffer()))
          .toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        this.naturalWidth = width;
        this.naturalHeight = height;
        this.pixels = { data: new Uint8ClampedArray(data), width, height };
      }
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key));
  }
  t.after(() => {
    for (const url of urls) assert.equal(resolveObjectURL(url), undefined, "Blob URL must be revoked");
  });
  return { urls, canvas };
}

test("reads a real QR PNG when BarcodeDetector is unavailable", async (t) => {
  browser(t);
  assert.equal(await readCodeImage(png()), "GALERI-QR-2026");
});

test("reads the QR locally after native detection fails or returns no code", async (t) => {
  let attempts = 0;
  browser(t, class {
    async detect() {
      if (++attempts === 1) throw new Error("Native detector not available");
      return [];
    }
  });
  for (let attempt = 0; attempt < 2; attempt++) assert.equal(await readCodeImage(png()), "GALERI-QR-2026");
  assert.equal(attempts, 2);
});

test("returns native barcode payload unchanged", async (t) => {
  const detect = t.mock.fn(async () => [{ rawValue: " " }, { rawValue: "  BAR-0007  " }]);
  const { canvas } = browser(t, class { detect = detect; });
  assert.equal(await readCodeImage(png()), "  BAR-0007  ");
  assert.deepEqual(detect.mock.calls.map((call) => call.arguments), [[canvas]]);
});

test("prompts to retry a blank PNG or corrupt file and can then read a valid QR", async (t) => {
  const { urls } = browser(t);
  const blank = await sharp({ create: { width: 145, height: 145, channels: 3, background: "white" } }).png().toBuffer();
  await assert.rejects(readCodeImage(png(blank)), /Kode tidak terbaca/);
  await assert.rejects(readCodeImage(png("not a PNG")), /Gambar tidak dapat dibaca/);
  assert.equal(await readCodeImage(png()), "GALERI-QR-2026");
  assert.equal(urls.length, 3);
});

test("rejects non-images and files over 16 MiB before loading", async (t) => {
  const { urls } = browser(t);
  await assert.rejects(readCodeImage(new File([qr], "kode.txt", { type: "text/plain" })), /Pilih gambar/);
  await assert.rejects(readCodeImage(png(new Uint8Array(16 * 1024 * 1024 + 1))), /Gambar terlalu besar/);
  assert.deepEqual(urls, []);
});
