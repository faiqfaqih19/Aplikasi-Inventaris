import { bindings, defineConfig } from "cf/config";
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
    env: {
      SUPABASE_URL: bindings.secret(),
      SUPABASE_PUBLISHABLE_KEY: bindings.secret(),
      SUPABASE_SECRET_KEY: bindings.secret(),
      PHOTOS: bindings.r2({ name: "inventaris-pakaian-dev-foto" }),
      DRIVE_SYNC: bindings.queue({ name: "inventaris-pakaian-dev-drive" }),
    },
  },
});
