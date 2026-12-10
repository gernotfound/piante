import { bindings, defineConfig } from "cf/config";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "piantee",
    entrypoint: "./cloudflare/worker/index.js",
    compatibilityDate: "2026-08-06",
    workersDev: true,
    previewUrls: false,
    assets: {
      runWorkerFirst: ["/api", "/api/*"],
      notFoundHandling: "none"
    },
    env: {
      DB: bindings.d1({ name: "piantee-db", id: "f85671bc-a83c-4319-aa0f-503d0a81f042" }),
      KINDE_ISSUER: bindings.secret(),
      KINDE_SITE_ORIGIN: bindings.secret(),
      KINDE_CLIENT_ID: bindings.secret(),
      KINDE_CLIENT_SECRET: bindings.secret(),
      KINDE_OWNER_SUB: bindings.secret(),
      KINDE_SESSION_KEY: bindings.secret(),
      // Same Worker and D1; only the explicitly built maintenance package adds this binding.
      ...(mode === "maintenance" ? { PIANTEE_RECOVERY_LOCK: bindings.text("locked") } : {})
    }
  }
}));
