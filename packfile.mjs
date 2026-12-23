#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { exportDirectory } from "./lib/build-node.mjs";
import { fromDirectory } from "./lib/from-directory.mjs";
import { toArchive } from "./lib/to-archive.mjs";
import { fromArchive } from "./lib/from-archive.mjs";
import { createRouter } from "./lib/create-router.mjs";
import { decodeRequestPath } from "./lib/path-safety.mjs";
import { decompileDirectory } from "./compat.mjs";

function log(level, message) {
  const timestamp = new Date().toISOString();
  console[level](`[${timestamp}] ${level.toUpperCase()}: ${message}`);
}

// toArchive() and `export` write gzip(Web Bundle); other tools (sitefile's
// `EXPORT … AS wbn`) write a plain Web Bundle. `serve` and `decompress` read
// either: fromArchive()'s default `compressed: "auto"` checks the gzip magic.

const USAGE = `Usage: packfile <command>

  export <build-directory> <output.wbn>
  compress <path-to-folder> <path-to-file> [compression-level]
  decompress <path-to-file> <path-to-folder>
  serve <path-to-file> [port]

  -h, --help     Show this help
  -v, --version  Show the version`;

// The router, plus directory indexes: `/docs/` serves `docs/index.html`, and
// `/docs` redirects there so that the page's relative links resolve.
const serveFiles = (files) => {
  const router = createRouter(files, { alias: { "/": "index.html" } });
  return async (request) => {
    const response = await router(request);
    if (response.status !== 404) return response;
    const url = new URL(request.url);
    const { path, reason } = decodeRequestPath(url.pathname);
    if (reason) return response;
    const name = path.slice(1);
    if (name.endsWith("/")) {
      if (!files.has(`${name}index.html`)) return response;
      return router(new Request(new URL(`${url.pathname}index.html`, url), request));
    }
    if (!files.has(`${name}/index.html`)) return response;
    return new Response(null, {
      status: 301,
      headers: { Location: `${url.pathname}/${url.search}` },
    });
  };
};

const [, , command, ...args] = process.argv;

try {
  switch (command) {
    case "--help":
    case "-h": {
      console.log(USAGE);
      break;
    }
    case "--version":
    case "-v": {
      const pkg = await readFile(new URL("./package.json", import.meta.url), "utf8");
      console.log(JSON.parse(pkg).version);
      break;
    }
    case "export": {
      if (args.length !== 2) throw new Error("Usage: packfile export <build-directory> <output.wbn>");
      const result = await exportDirectory(args[0], args[1]);
      log("info", `Exported ${result.files.length} files to ${args[1]} (sha256 ${result.sha256})`);
      break;
    }
    case "compress": {
      if (args.length < 2 || args.length > 3) {
        throw new Error("Usage: packfile compress <path-to-folder> <path-to-file> [compression-level]");
      }
      let compressionLevel;
      if (args[2] !== undefined) {
        compressionLevel = parseInt(args[2]);
        if (isNaN(compressionLevel) || compressionLevel < 0 || compressionLevel > 9) {
          throw new Error("Compression level must be a number between 0 and 9");
        }
      }
      log("info", `Starting compression of folder ${args[0]}`);
      const map = await fromDirectory(args[0]);
      const buffer = await toArchive(map, { compress: true, compressionLevel });
      await writeFile(args[1], buffer);
      log("info", `Successfully compressed folder ${args[0]} to ${args[1]}`);
      break;
    }
    case "decompress": {
      if (args.length !== 2) {
        throw new Error("Usage: packfile decompress <path-to-file> <path-to-folder>");
      }
      log("info", `Starting decompression of file ${args[0]}`);
      const data = await readFile(args[0]);
      await decompileDirectory(data, args[1]);
      log("info", `Successfully decompressed file ${args[0]} to folder ${args[1]}`);
      break;
    }
    case "serve": {
      if (args.length < 1 || args.length > 2) {
        throw new Error("Usage: packfile serve <path-to-file> [port]");
      }
      const port = args[1] ? Number(args[1]) : 3000;
      if ((args[1] && !/^\d+$/.test(args[1])) || port > 65535) {
        throw new Error(`Port must be a number between 0 and 65535, got "${args[1]}"`);
      }
      log("info", `Starting server for file ${args[0]} on port ${port}`);
      const archiveData = await readFile(args[0]);
      const files = await fromArchive(archiveData); // compressed: "auto"
      const router = serveFiles(files);

      const server = createServer(async (req, res) => {
        try {
          // Checked before `new Request()`, which throws for TRACE.
          if (req.method !== "GET" && req.method !== "HEAD") {
            res.writeHead(405, { Allow: "GET, HEAD" });
            res.end("Method Not Allowed");
            return;
          }
          const url = new URL(req.url, `http://localhost:${port}`);
          const request = new Request(url, { method: req.method, headers: req.headers });
          const response = await router(request);
          res.writeHead(response.status, Object.fromEntries(response.headers));
          if (response.body) {
            const buf = Buffer.from(await response.arrayBuffer());
            res.end(buf);
          } else {
            res.end();
          }
        } catch (error) {
          log("error", `Failed to serve: ${error.message}`);
          res.writeHead(500);
          res.end("Internal Server Error");
        }
      });

      server.on("error", (error) => {
        log(
          "error",
          error.code === "EADDRINUSE" ? `Port ${port} is already in use` : error.message,
        );
        process.exit(1);
      });

      server.listen(port, () => {
        log("info", `Server running at http://localhost:${port}`);
      });
      break;
    }
    default:
      throw new Error("Unknown command. Available commands: export, compress, decompress, serve");
  }
} catch (error) {
  log("error", error.message);
  process.exit(1);
}
