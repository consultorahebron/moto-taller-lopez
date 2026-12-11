"use strict";

const { createServer } = require("node:http");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const index = readFileSync(join(__dirname, "public", "index.html"));
const port = Number(process.env.PORT ?? 10000);

const server = createServer((request, response) => {
  function send(status, type, content) {
    response.writeHead(status, {
      "Content-Type": type + "; charset=utf-8",
      "Content-Length": Buffer.byteLength(content),
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(request.method === "HEAD" ? undefined : content);
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    return send(405, "text/plain", "Method not allowed");
  }

  const path = request.url.split("?", 1)[0];
  if (path === "/health") return send(200, "text/plain", "ok");
  if (path === "/" || path === "/index.html") return send(200, "text/html", index);
  return send(404, "text/plain", "Not found");
});

server.listen(port, "0.0.0.0", () => {
  console.log("Taller Lopez listening on port " + server.address().port);
});
