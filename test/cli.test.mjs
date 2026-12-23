// CLI help, version, port handling and `serve`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, execFile } from "node:child_process";
import { createServer, request } from "node:http";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { fromFiles, toArchive } from "../index.mjs";

const cli = fileURLToPath(new URL("../packfile.mjs", import.meta.url));
const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args], { timeout: 10000 });

async function archive(t) {
  const dir = await mkdtemp(join(tmpdir(), "packfile-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "site.wbn.gz");
  await writeFile(
    file,
    await toArchive(await fromFiles({ "index.html": "root", "docs/index.html": "docs", "plain.txt": "plain" })),
  );
  return file;
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function serve(t) {
  const file = await archive(t);
  const port = await freePort();
  const child = spawn(process.execPath, [cli, "serve", file, String(port)], { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    let log = "";
    child.stdout.on("data", (d) => {
      log += d;
      if (log.includes("Server running")) resolve();
    });
    child.on("exit", (code) => reject(new Error(`exited ${code}: ${log}`)));
  });
  return port;
}

// fetch() refuses TRACE, so use node:http.
const send = (port, path, { method = "GET", headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });

await test("--help and --version exit 0", async () => {
  for (const flag of ["--help", "-h"]) assert.match((await run(flag)).stdout, /Usage:/);
  for (const flag of ["--version", "-v"]) assert.equal((await run(flag)).stdout.trim(), version);
});

await test("serve rejects a port that is not a number in range", async (t) => {
  const file = await archive(t);
  for (const port of ["abc", "80x", "70000", "-1"]) {
    await assert.rejects(
      () => run("serve", file, port),
      (error) => error.code === 1 && /Port must be/.test(error.stderr),
      port,
    );
  }
});

await test("serve reports a busy port without a stack trace", async (t) => {
  const file = await archive(t);
  const blocker = createServer();
  await new Promise((resolve) => blocker.listen(0, resolve));
  t.after(() => blocker.close());
  const { port } = blocker.address();
  await assert.rejects(
    () => run("serve", file, String(port)),
    (error) =>
      error.code === 1 && /already in use/.test(error.stderr) && !/\n\s+at /.test(error.stderr),
  );
});

await test("serve answers TRACE with 405", async (t) => {
  const port = await serve(t);
  const res = await send(port, "/", { method: "TRACE" });
  assert.equal(res.status, 405);
  assert.equal(res.headers.allow, "GET, HEAD");
});

await test("serve resolves directory indexes", async (t) => {
  const port = await serve(t);
  const index = await send(port, "/docs/");
  assert.equal(index.status, 200);
  assert.equal(index.body, "docs");
  assert.equal(
    (await send(port, "/docs/", { headers: { "if-none-match": index.headers.etag } })).status,
    304,
  );
  const redirect = await send(port, "/docs?a=1");
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.location, "/docs/?a=1");
  for (const path of ["/nope", "/nope/", "/plain.txt/"]) {
    assert.equal((await send(port, path)).status, 404, path);
  }
  assert.equal((await send(port, "/docs/", { method: "POST" })).status, 405);
});
