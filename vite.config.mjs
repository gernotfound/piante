import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import cfConfig from "./cloudflare.config.ts";

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL("./cloudflare/dist/", import.meta.url)),
  publicDir: fileURLToPath(new URL("./cloudflare/public/", import.meta.url)),
  plugins: [cloudflare({ config: () => cfConfig({ mode, isPreview: false }) })],
  environments: { client: { build: { rollupOptions: { input: {
    index: fileURLToPath(new URL("./cloudflare/dist/index.html", import.meta.url)),
    admin: fileURLToPath(new URL("./cloudflare/dist/admin.html", import.meta.url))
  } } } } }
}));
