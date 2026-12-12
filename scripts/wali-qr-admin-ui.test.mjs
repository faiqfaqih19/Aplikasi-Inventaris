import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("admin melihat tombol terbitkan dan cabut QR wali; QR belum tampil sebelum diterbitkan", async () => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom", logLevel: "silent" });
  try {
    const { WaliQrAdmin } = await vite.ssrLoadModule("/src/components/WaliQrAdmin.tsx");
    const html = renderToStaticMarkup(createElement(WaliQrAdmin, { api: async () => null, roomName: "K01", student: { id: "s1", kode: "T-0001", nama: "Uji", kelas: "7" } }));
    assert.match(html, /Terbitkan QR wali/);
    assert.match(html, /Cabut QR wali/);
    assert.match(html, /Kartu lama T-#### tetap berlaku sampai QR wali diterbitkan ulang atau dicabut/);
    assert.doesNotMatch(html, /<svg/, "QR tidak boleh tampil sebelum diterbitkan");
    const gallery = (await vite.ssrLoadModule("/src/components/StudentGallery.tsx")).StudentGallery;
    assert.equal(typeof gallery, "function");
  } finally { await vite.close(); }
});
