// 로컬 확인용: node:sqlite로 D1을 흉내 내고, 실제 RSA 키로 Access 토큰을 만들어 함수를 그대로 실행한다.
import http from "node:http";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync, createSign } from "node:crypto";
import { onRequest } from "../functions/api/[[path]].js";

const TEAM = "test-team.cloudflareaccess.com", AUD = "aud-123";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => String(u).startsWith(`https://${TEAM}/cdn-cgi/access/certs`) ? new Response(JSON.stringify({ keys: [jwk] })) : realFetch(u, o);
const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export function token(over = {}) {
  const h = b({ alg: "RS256", kid: "k1" }), p = b({ aud: [AUD], iss: `https://${TEAM}`, exp: Math.floor(Date.now() / 1000) + 600, email: "staff@example.com", ...over });
  return `${h}.${p}.${createSign("RSA-SHA256").update(`${h}.${p}`).sign(privateKey).toString("base64url")}`;
}
const sql = new DatabaseSync(":memory:");
const stmt = (q, args = []) => ({
  bind: (...a) => stmt(q, a),
  run: async () => { const r = sql.prepare(q).run(...args); return { meta: { changes: Number(r.changes) } }; },
  first: async () => sql.prepare(q).get(...args) ?? null,
  all: async () => ({ results: sql.prepare(q).all(...args) }),
});
const DB = { prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); } };
export const env = { DB, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
export const call = (path, { method = "GET", body, tok = token(), envOver } = {}) =>
  onRequest({ request: new Request("http://localhost:8788/api/" + path, { method, headers: { ...(tok ? { "Cf-Access-Jwt-Assertion": tok } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }), env: envOver || env, params: { path: path.split("/") } });

if (process.argv[2] === "serve") {
  http.createServer(async (req, res) => {
    if (req.url.startsWith("/api/")) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await call(req.url.slice(5), { method: req.method, body: chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined });
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text());
    } else { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(fs.readFileSync(new URL("../public/index.html", import.meta.url))); }
  }).listen(8788, () => console.log("http://localhost:8788"));
}
