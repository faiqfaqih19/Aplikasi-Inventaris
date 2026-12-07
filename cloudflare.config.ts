import { bindings, defineConfig, triggers } from "cf/config";
import * as inventoryWorker from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "inventaris-pakaian-dev",
    entrypoint: inventoryWorker,
    compatibilityDate: "2026-12-02",
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api", "/api/*"],
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      traces: { enabled: true },
    },
    triggers: [
      triggers.queue({
        name: "inventaris-pakaian-dev-drive",
        maxBatchSize: 5,
        maxRetries: 3,
        retryDelay: 60,
      }),
      triggers.queue({
        name: "inventaris-pakaian-dev-warna",
        maxBatchSize: 3,
        maxRetries: 3,
        retryDelay: 60,
      }),
    ],
    env: {
      SUPABASE_URL: bindings.secret(),
      SUPABASE_PUBLISHABLE_KEY: bindings.secret(),
      SUPABASE_SECRET_KEY: bindings.secret(),
      PHOTOS: bindings.r2({ name: "inventaris-pakaian-dev-foto" }),
      DRIVE_SYNC: bindings.queue({ name: "inventaris-pakaian-dev-drive" }),
      WARNA_AI: bindings.queue({ name: "inventaris-pakaian-dev-warna" }),
      // Workers AI tidak punya simulator lokal; dev wajib remote. Hanya salinan kecil 512 px yang dikirim.
      AI: bindings.ai({ dev: { remote: true } }),
      IMAGES: bindings.images(),
    },
  },
});
