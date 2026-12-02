// 거래처 관리페이지 저장 API (Cloudflare Pages Functions + D1)
// 모든 요청은 Cloudflare Access 로그인 토큰을 직접 검증한다. 설정이 빠지면 열리지 않고 막힌다.

const PATH_OK = /^(store\/(clients|agency|tasks|projects|attend|manual|history|files|members|office)|months\/\d{4}-(0[1-9]|1[0-2])|checks\/(vat-\d{4}-[1-4]|(corp|income|pay)-\d{4}))$/;
const MAX_BODY = 1024 * 1024;
let certCache = { at: 0, keys: null, team: "" };

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

function b64url(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function accessKeys(team) {
  const now = Date.now();
  if (certCache.keys && certCache.team === team && now - certCache.at < 3600_000) return certCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("certs");
  const { keys } = await res.json();
  certCache = { at: now, keys, team };
  return keys;
}

/** Access 토큰을 검증하고 로그인한 사람의 이메일을 돌려준다. 실패하면 null. */
async function verify(request, env) {
  const team = String(env.ACCESS_TEAM_DOMAIN || "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const aud = String(env.ACCESS_AUD || "");
  if (!team || !aud) return { setup: true };
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
    if (header.alg !== "RS256") return null;
    let keys = await accessKeys(team);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      certCache.keys = null;
      keys = await accessKeys(team);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
    if (!ok) return null;
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp < now) return null;
    if (payload.iss !== `https://${team}`) return null;
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) return null;
    const email = String(payload.email || "").toLowerCase();
    if (!email) return null;
    const allow = String(env.ALLOWED_EMAILS || "").toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (allow.length && !allow.includes(email)) return null;
    return { email };
  } catch {
    return null;
  }
}

function merge(target, patch) {
  for (const k of Object.keys(patch)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    const v = patch[k];
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if (!target[k] || typeof target[k] !== "object" || Array.isArray(target[k])) target[k] = {};
      merge(target[k], v);
    } else target[k] = v;
  }
  return target;
}

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

async function ensure(db) {
  await db
    .prepare("CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, body TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updated_at TEXT, updated_by TEXT)")
    .run();
}

async function allDocs(db) {
  const { results } = await db.prepare("SELECT path, body, version FROM docs").all();
  const docs = {};
  for (const r of results || []) docs[r.path] = { body: JSON.parse(r.body), version: r.version };
  return docs;
}

async function patchDoc(db, path, patch, email) {
  for (let i = 0; i < 6; i++) {
    const row = await db.prepare("SELECT body, version FROM docs WHERE path = ?").bind(path).first();
    const now = new Date().toISOString();
    if (!row) {
      const body = JSON.stringify(merge({}, patch));
      const r = await db.prepare("INSERT OR IGNORE INTO docs (path, body, version, updated_at, updated_by) VALUES (?, ?, 1, ?, ?)").bind(path, body, now, email).run();
      if (r.meta && r.meta.changes === 1) return 1;
      continue;
    }
    const body = JSON.stringify(merge(JSON.parse(row.body), patch));
    if (body.length > MAX_BODY) throw new Error("too_large");
    const r = await db.prepare("UPDATE docs SET body = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE path = ? AND version = ?").bind(body, now, email, path, row.version).run();
    if (r.meta && r.meta.changes === 1) return row.version + 1;
  }
  throw new Error("busy");
}

export async function onRequest({ request, env, params }) {
  const route = (Array.isArray(params.path) ? params.path : [params.path]).filter(Boolean).join("/");
  if (!env.DB) return json({ error: "setup", message: "D1 데이터베이스가 연결되지 않았습니다. Pages 설정에서 DB 바인딩을 추가해 주세요." }, 503);
  const who = await verify(request, env);
  if (who && who.setup) return json({ error: "setup", message: "로그인 설정(ACCESS_TEAM_DOMAIN, ACCESS_AUD)이 아직 없습니다." }, 503);
  if (!who) return json({ error: "unauthorized", message: "로그인이 필요합니다." }, 401);

  const method = request.method;
  if (method !== "GET") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== new URL(request.url).origin) return json({ error: "forbidden" }, 403);
    if (!(request.headers.get("content-type") || "").includes("application/json")) return json({ error: "bad_request" }, 400);
  }
  await ensure(env.DB);

  if (method === "GET" && (route === "state" || route === "export")) {
    const docs = await allDocs(env.DB);
    if (route === "export") {
      const out = {};
      for (const p of Object.keys(docs)) out[p] = docs[p].body;
      return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), docs: out }, null, 1), {
        headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="clients-backup-${new Date().toISOString().slice(0, 10)}.json"`, "cache-control": "no-store" },
      });
    }
    return json({ user: who.email, docs });
  }

  if (method === "POST" && (route === "patch" || route === "import")) {
    const text = await request.text();
    if (text.length > MAX_BODY * 2) return json({ error: "too_large" }, 413);
    let data;
    try { data = JSON.parse(text); } catch { return json({ error: "bad_request" }, 400); }
    try {
      if (route === "patch") {
        if (!isObj(data) || typeof data.path !== "string" || !PATH_OK.test(data.path) || !isObj(data.patch)) return json({ error: "bad_request" }, 400);
        const version = await patchDoc(env.DB, data.path, data.patch, who.email);
        return json({ ok: true, version });
      }
      if (!isObj(data) || !isObj(data.docs)) return json({ error: "bad_request" }, 400);
      const paths = Object.keys(data.docs);
      if (!paths.length || paths.some((p) => !PATH_OK.test(p) || !isObj(data.docs[p]))) return json({ error: "bad_request" }, 400);
      const now = new Date().toISOString();
      await env.DB.batch(
        paths.map((p) =>
          env.DB.prepare("INSERT INTO docs (path, body, version, updated_at, updated_by) VALUES (?, ?, 1, ?, ?) ON CONFLICT(path) DO UPDATE SET body = excluded.body, version = docs.version + 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by").bind(p, JSON.stringify(data.docs[p]), now, who.email),
        ),
      );
      return json({ ok: true, imported: paths.length });
    } catch (e) {
      const m = String((e && e.message) || "");
      if (m === "too_large") return json({ error: "too_large" }, 413);
      if (m === "busy") return json({ error: "busy" }, 409);
      return json({ error: "server" }, 500);
    }
  }
  return json({ error: "not_found" }, 404);
}
