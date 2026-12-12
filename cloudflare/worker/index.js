// Worker-side API only. This module must never be copied into public static assets.
import { verifyKindeOwner, handleKindeAuth } from "./kinde-auth.js";
import { requestEnvironment } from "./request-database.js";
import { readAdminBackup, BackupTooLarge } from "./admin-backup.js";
import { InvalidAdminQuery, isAdminInventoryPath, readAdminInventory } from "./admin-inventory.js";
import { adminMutation } from "./admin-writes.js";
import { adminCultivation } from "./admin-cultivation.js";
import { adminPlaces } from "./admin-places.js";
import { adminEvents } from "./admin-events.js";
import { adminPhotoRoute,publicPhotoRoute } from "./photo-routes.js";
import { InvalidInput, parseListParams, listCatalog, listCategories, getCatalogItem } from "./public-catalog.js";

const OWNER_SESSION_PATH = "/api/v1/admin/session";
const CATALOG_PATH = "/api/v1/catalog";
const CATEGORIES_PATH = "/api/v1/catalog/categories";
const ITEM_PATH = /^\/api\/v1\/catalog\/([A-Za-z0-9_-]{1,96})$/;
const RESPONSE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff"
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...RESPONSE_HEADERS, ...extraHeaders }
  });
}

function failure(status, code, extraHeaders) {
  return json({ error: { code } }, status, extraHeaders);
}

function dbFromEnv(env) {
  if (!env?.DB || typeof env.DB.prepare !== "function") return null;
  return env.DB;
}


export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // The provider binding is independent of the D1 snapshot being restored.
    // Any configured value closes the API; only removing the binding reopens it.
    if (path === "/api" || path.startsWith("/api/")) {
      if (env?.PIANTEE_RECOVERY_LOCK !== undefined) {
        return failure(503, "maintenance", { "Retry-After": "60" });
      }
      env = requestEnvironment(env);
    }

    const authResponse = await handleKindeAuth(request, env);
    if (authResponse) return authResponse;

    // Nothing under /api can ever fall through to an SPA or static-asset 200.
    if (path === "/api" || path.startsWith("/api/")) {
      if (path === "/api/v1/admin" || path.startsWith("/api/v1/admin/")) {
        // The origin validates the Kinde owner even on alternate routes.
        // All private data operations require verified Kinde owner session.
        let authorized;
        try { authorized = await verifyKindeOwner(request, env); }
        catch { return failure(503, "service_unavailable"); }
        if (!authorized) return failure(403, "forbidden");
        if (path === OWNER_SESSION_PATH) {
          if (request.method !== "GET") return failure(405, "method_not_allowed",{Allow:"GET"});
          if (url.search) return failure(400,"invalid_request");
          return json({authenticated:true});
        }
        const db=dbFromEnv(env);
        if(!db) return failure(503,"service_unavailable");
        if (path === "/api/v1/admin/backup") {
          if (request.method !== "POST") return failure(405, "method_not_allowed", {Allow:"POST"});
          if (url.search) return failure(400, "invalid_request");
          if (request.headers.get("Origin") !== url.origin ||
              ![null,"same-origin"].includes(request.headers.get("Sec-Fetch-Site")))
            return failure(403, "forbidden");
          try {
            const backup = await readAdminBackup(db);
            // Do not release private data if logout/revocation happened during
            // the snapshot. The second read is independent of the export batch.
            if (!(await verifyKindeOwner(request,env))) return failure(403,"forbidden");
            return new Response(backup.body,{headers:{...RESPONSE_HEADERS,
              "Content-Disposition":'attachment; filename="'+backup.filename+'"',
              "Cross-Origin-Resource-Policy":"same-origin"}});
          } catch (error) {
            return error instanceof BackupTooLarge ? failure(413,"backup_too_large") :
              failure(503,"service_unavailable");
          }
        }
        const photos=await adminPhotoRoute(request,db,url,()=>verifyKindeOwner(request,env));
        if(photos)return photos;
        const mutation=await adminMutation(request,db,url);
        if(mutation) return mutation;
        const cultivation=await adminCultivation(request,db,url);
        if(cultivation) return cultivation;
        const places=await adminPlaces(request,db,url);
        if(places)return places;
        const events=await adminEvents(request,db,url);
        if(events)return events;
        const inventory=isAdminInventoryPath(path);
        if(!inventory) return failure(403,"admin_unavailable");
        if(request.method!=="GET") return failure(405,"method_not_allowed",{Allow:"GET"});
        try {
          const data = await readAdminInventory(db, path, url.searchParams);
          return data === null ? failure(404, "not_found") : json(data);
        } catch (error) {
          if (error instanceof InvalidAdminQuery) return failure(400, "invalid_request");
          // Never expose private fields, SQL or D1 failure details in errors.
          return failure(503, "service_unavailable");
        }
      }
      if(path.startsWith("/api/v1/catalog/photos/")){
        const db=dbFromEnv(env);
        if(!db)return failure(503,"service_unavailable");
        const photo=await publicPhotoRoute(request,db,url);
        return photo??failure(404,"not_found");
      }
      const isList = path === CATALOG_PATH;
      const isCategories = path === CATEGORIES_PATH;
      const item = path.match(ITEM_PATH);
      if (!isList && !isCategories && !item) return failure(404, "not_found");
      if (request.method !== "GET") return failure(405, "method_not_allowed", { Allow: "GET" });
      if (!isList && url.search) return failure(400, "invalid_request");

      let page;
      try {
        if (isList) page = parseListParams(url.searchParams);
      } catch {
        return failure(400, "invalid_request");
      }

      // Missing bindings and D1 failures must not be presented as an empty catalog.
      const db = dbFromEnv(env);
      if (!db) return failure(503, "service_unavailable");
      try {
        if (isList) return json(await listCatalog(db, page));
        if (isCategories) return json(await listCategories(db));
        const record = await getCatalogItem(db, item[1]);
        return record === null ? failure(404, "not_found") : json(record);
      } catch (error) {
        if (error instanceof InvalidInput) return failure(400, "invalid_request");
        // Do not expose D1 errors, binding names or query text to visitors.
        return failure(503, "service_unavailable");
      }
    }

    // Static Assets serve public files; without their binding, never claim to
    // serve a valid application when the Worker receives a non-API request.
    if (env?.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }
    return failure(404, "not_found");
  }
};
