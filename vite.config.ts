import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  server: {
    fs: {
      deny: [
        ".env",
        ".env.*",
        ".dev.vars",
        ".dev.vars.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/.local/**",
        "**/client_secret*.json",
        "**/credentials*.json",
        "**/signing_keys.json",
        "**/PRD_Aplikasi_Inventaris_Pakaian_Santri_v1.md",
      ],
    },
  },
});
