// Exercise the actual TS API/auth/cache modules without a backend or real data.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const ts = require("../frontend/node_modules/typescript");
function compile(file, imports = {}) {
  let source = readFileSync(new URL(`../frontend/src/lib/${file}.ts`, import.meta.url), "utf8");
  for (const [name, url] of Object.entries(imports)) source = source.replaceAll(`"${name}"`, JSON.stringify(url));
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  return `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
}
const stored = new Map();
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null,
  setItem: (k, v) => stored.set(k, v),
  removeItem: (k) => stored.delete(k),
};
globalThis.window = new EventTarget();
const cacheURL = compile("api-cache");
const authURL = compile("auth", { "@/lib/api-cache": cacheURL });
const apiURL = compile("api", { "@/lib/auth": authURL, "@/lib/api-cache": cacheURL });
const { apiFetch } = await import(apiURL);
const { setToken, clearToken } = await import(authURL);
const { clearApiCache } = await import(cacheURL);
let calls = 0;
let now = 100;
const realNow = Date.now;
Date.now = () => now;
let handler;
globalThis.fetch = async (path, options) => { calls++; return handler(path, options); };
const json = (data, status = 200) => Response.json(data, { status });
const reset = () => { setToken("session-a"); clearApiCache(); calls = 0; handler = () => json([{ id: "private-record-a" }]); };
const tests = [];
async function test(name, fn) { reset(); await fn(); tests.push(name); console.log(`  ✓ ${name}`); }
try {
  await test("simultaneous identical GETs share one network request and independent bodies", async () => {
    const responses = await Promise.all([apiFetch("/api/patients"), apiFetch("/api/patients")]);
    assert.equal(calls, 1);
    assert.deepEqual(await responses[0].json(), await responses[1].json());
    await apiFetch("/api/patients"); assert.equal(calls, 1);
  });
  await test("TTL expiry and explicit refresh fetch new data", async () => {
    await apiFetch("/api/patients"); now += 15_001;
    await apiFetch("/api/patients"); assert.equal(calls, 2);
    await apiFetch("/api/patients", { cache: "no-store" }); assert.equal(calls, 3);
    await apiFetch("/api/patients"); assert.equal(calls, 4);
  });
  await test("successful writes invalidate navigation data", async () => {
    await apiFetch("/api/patients");
    await apiFetch("/api/patients", { method: "POST", body: "{}" });
    await apiFetch("/api/patients"); assert.equal(calls, 3);
  });
  await test("ambiguous failed writes invalidate cached data", async () => {
    await apiFetch("/api/patients");
    handler = () => { throw new Error("network interrupted"); };
    await assert.rejects(apiFetch("/api/patients", { method: "POST", body: "{}" }));
    handler = () => json([]);
    assert.deepEqual(await (await apiFetch("/api/patients")).json(), []);
    assert.equal(calls, 3);
  });
  await test("a read started before an edit cannot repopulate the cache", async () => {
    let release;
    handler = () => new Promise((resolve) => { release = resolve; });
    const old = apiFetch("/api/patients");
    handler = () => json([]);
    await apiFetch("/api/patients", { method: "POST", body: "{}" });
    release(json([{ id: "old" }])); await old;
    assert.deepEqual(await (await apiFetch("/api/patients")).json(), []);
    assert.equal(calls, 3);
  });
  await test("logout and account switches cannot reuse another account's records", async () => {
    await apiFetch("/api/patients"); clearToken(); setToken("session-b");
    handler = () => json([{ id: "private-record-b" }]);
    assert.deepEqual(await (await apiFetch("/api/patients")).json(), [{ id: "private-record-b" }]);
    assert.equal(calls, 2);
    assert(!JSON.stringify([...stored]).includes("private-record"), "records must not be persisted to localStorage");
  });
  await test("financial results and authorization failures are never cached", async () => {
    await apiFetch("/api/billing/dashboard"); await apiFetch("/api/billing/dashboard");
    handler = () => json({ error: "denied" }, 403);
    await apiFetch("/api/patients"); await apiFetch("/api/patients");
    assert.equal(calls, 4);
  });
  await test("cross-tab writes and returning to the window clear cached reads", async () => {
    await apiFetch("/api/patients");
    const event = new Event("storage"); Object.defineProperty(event, "key", { value: "ehr_cache_revision" });
    window.dispatchEvent(event);
    await apiFetch("/api/patients"); window.dispatchEvent(new Event("focus"));
    await apiFetch("/api/patients"); assert.equal(calls, 3);
  });
  await test("caller-owned abort signals don't share another caller's request", async () => {
    await Promise.all([apiFetch("/api/patients", { signal: new AbortController().signal }), apiFetch("/api/patients")]);
    assert.equal(calls, 2);
  });
  await test("the response count is bounded", async () => {
    for (let i = 0; i < 66; i++) await apiFetch(`/api/patients/record-${i}`);
    await apiFetch("/api/patients/record-0"); assert.equal(calls, 67);
  });
} finally { Date.now = realNow; }
console.log(`\nAPI cache: ${tests.length}/${tests.length} checks passed`);
