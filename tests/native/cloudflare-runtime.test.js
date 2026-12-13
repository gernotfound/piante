// Keep the native runtime suite under one CI entrypoint; cases remain isolated per test.
import "./cloudflare-public.cases.js";
import "./cloudflare-owner.cases.js";
import "./cloudflare-auth.cases.js";
import "./cloudflare-places.cases.js";
import "./cloudflare-events.cases.js";
import "./cloudflare-inventory-state.cases.js";
import "./cloudflare-batch.cases.js";
import "./cloudflare-recovery.cases.js";
import "./cloudflare-backup.cases.js";
import "./cloudflare-photo-backup.cases.js";
import "./cloudflare-photo-api.cases.js";
import "./cloudflare-optional-specimen.cases.js";
