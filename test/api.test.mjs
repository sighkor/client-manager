import assert from "node:assert/strict";
import { call, token, env } from "./server.mjs";
const j = async (r) => ({ status: r.status, body: await r.json() });

assert.equal((await call("state", { tok: null })).status, 401, "토큰 없으면 거부");
assert.equal((await call("state", { tok: token({ aud: ["other"] }) })).status, 401, "다른 앱 토큰 거부");
assert.equal((await call("state", { tok: token({ exp: 1 }) })).status, 401, "만료 토큰 거부");
assert.equal((await call("state", { tok: token().slice(0, -4) + "AAAA" })).status, 401, "서명 위조 거부");
assert.equal((await call("state", { envOver: { DB: env.DB } })).status, 503, "설정 없으면 닫힘");
assert.equal((await call("state", { envOver: { ...env, ALLOWED_EMAILS: "boss@example.com" } })).status, 401, "허용 목록 밖 이메일 거부");

let r = await j(await call("state"));
assert.equal(r.status, 200); assert.deepEqual(r.body.docs, {}); assert.equal(r.body.user, "staff@example.com");
assert.equal((await call("patch", { method: "POST", body: { path: "evil/x", patch: {} } })).status, 400, "허용 안 된 경로 거부");
r = await j(await call("patch", { method: "POST", body: { path: "months/2026-11", patch: { rows: { a: { items: { wage: "미진행", biz: "완료" } } } } } }));
assert.equal(r.body.version, 1);
r = await j(await call("patch", { method: "POST", body: { path: "months/2026-11", patch: { rows: { a: { items: { wage: "완료" } }, b: { memo: "x" } } } } }));
assert.equal(r.body.version, 2);
r = await j(await call("state"));
assert.deepEqual(r.body.docs["months/2026-11"].body, { rows: { a: { items: { wage: "완료", biz: "완료" } }, b: { memo: "x" } } }, "깊은 병합");
r = await j(await call("import", { method: "POST", body: { docs: { "store/clients": { rows: { c1: { name: "가" } } } } } }));
assert.equal(r.body.imported, 1);
const ex = await call("export"); assert.match(ex.headers.get("content-disposition"), /attachment/);
assert.ok((await ex.json()).docs["store/clients"].rows.c1);
for (const k of ["tasks", "projects", "attend", "manual", "history", "files", "members", "office"])
  assert.equal((await call("patch", { method: "POST", body: { path: "store/" + k, patch: { rows: { x1: { title: "t" } } } } })).status, 200, "store/" + k + " 저장");
assert.equal((await call("patch", { method: "POST", body: { path: "store/secrets", patch: {} } })).status, 400, "없는 저장소 거부");
console.log("API 확인 22건 통과");
