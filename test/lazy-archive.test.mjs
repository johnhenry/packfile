// `toArchive()` / `toWebBundle()` take an eager Map; a LazyFileMap is refused
// with an error that says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { fromDirectoryLazy, toArchive } from "../index.mjs";
import { toArchive as toArchiveBrowser } from "../browser.mjs";
import { toWebBundle } from "../lib/web-bundle.mjs";

const dir = fileURLToPath(new URL("../demo/static", import.meta.url));
const expected = { name: "TypeError", message: /LazyFileMap/ };

await test("archive writers reject a LazyFileMap with a clear TypeError", async () => {
  const lazy = await fromDirectoryLazy(dir);
  await assert.rejects(() => toArchive(lazy), expected);
  await assert.rejects(() => toArchiveBrowser(lazy), expected);
  assert.throws(() => toWebBundle(lazy, { baseURL: "https://example.com/" }), expected);
});
