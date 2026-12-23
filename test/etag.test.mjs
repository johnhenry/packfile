// ETag behaviour of `withCache` and `createRouter`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { withCache } from "../cache.mjs";
import { createRouter } from "../lib/create-router.mjs";
import { fromFiles } from "../lib/files.mjs";

const url = "http://localhost/index.html";
const get = (handler, headers = {}, method = "GET") => handler(new Request(url, { method, headers }));

await test("withCache: a HEAD response without a body gets no ETag of the empty body", async () => {
  const handler = withCache(async (r) => new Response(r.method === "HEAD" ? null : "body"));
  const head = await get(handler, {}, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("etag"), null);
  assert.equal(head.headers.get("cache-control"), "public, max-age=3600");
});

await test("withCache: an empty GET body still gets an ETag", async () => {
  const res = await get(withCache(async () => new Response(null)));
  assert.match(res.headers.get("etag"), /^"[0-9a-f]{64}"$/);
});

const handlers = {
  withCache: async () => withCache(async () => new Response("body")),
  "withCache (weak)": async () => withCache(async () => new Response("body"), { weak: true }),
  createRouter: async () => createRouter(await fromFiles({ "index.html": "body" })),
};

for (const [name, make] of Object.entries(handlers)) {
  await test(`${name}: If-None-Match uses weak comparison, lists and "*"`, async () => {
    const handler = await make();
    const etag = (await get(handler)).headers.get("etag");
    const opaque = etag.replace(/^W\//, "");
    for (const value of [etag, opaque, `W/${opaque}`, `"zzz", ${etag}`, `"a,b",W/${opaque}`, "*"]) {
      const res = await get(handler, { "if-none-match": value });
      assert.equal(res.status, 304, value);
      assert.equal(res.headers.get("etag"), etag);
      assert.ok(res.headers.get("cache-control"), value);
    }
    for (const value of ['"zzz"', 'W/"zzz", "yyy"', opaque.slice(1, -1)]) {
      assert.equal((await get(handler, { "if-none-match": value })).status, 200, value);
    }
  });
}
