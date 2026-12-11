"use strict";

const { createServer } = require("node:http");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createHash, timingSafeEqual } = require("node:crypto");

const index = readFileSync(join(__dirname, "public", "index.html"));
const port = Number(process.env.PORT ?? 10000);
const databaseUrl = process.env.DATABASE_URL;
const users = Object.entries(JSON.parse(process.env.TALLER_USERS || "{}"));
if (databaseUrl && (!users.length || users.some(([name,password]) => !name || name.includes(":") || typeof password !== "string" || password.length < 12))) {
  throw new Error("Define TALLER_USERS con usuarios y contraseñas de al menos 12 caracteres.");
}
const pool = databaseUrl ? new (require("pg").Pool)({connectionString: databaseUrl}) : null;
const digest = value => createHash("sha256").update(value).digest();
const credentials = users.map(([name,password]) => digest(name + ":" + password));

function authorized(request) {
  const header = request.headers.authorization;
  if (!header?.startsWith("Basic ")) return false;
  const received = digest(Buffer.from(header.slice(6), "base64"));
  return credentials.some(expected => timingSafeEqual(expected, received));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 5 * 1024 * 1024) throw Object.assign(new Error(), {status:413});
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error(), {status:400}); }
}

function valid({revision,data} = {}) {
  return Number.isSafeInteger(revision) && revision >= 0 && data?.version === 1 &&
    typeof data.shop === "string" && /^[A-Z]{3}$/.test(data.currency) &&
    Array.isArray(data.workers) && data.workers.length === 5 && data.workers.every(name => typeof name === "string") &&
    Number.isSafeInteger(data.next) && data.next >= 1 && Array.isArray(data.orders) && Array.isArray(data.expenses);
}

const server = createServer(async (request, response) => {
  const path = request.url.split("?", 1)[0];
  const method = request.method;
  const send = (status, type, content) => {
    response.writeHead(status, {"Content-Type":type + "; charset=utf-8","Content-Length":Buffer.byteLength(content),
      "Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
    response.end(method === "HEAD" ? undefined : content);
  };
  const json = (status, data) => send(status,"application/json",JSON.stringify(data));
  try {
    if (path === "/health" && (method === "GET" || method === "HEAD")) {
      if (pool) await pool.query("SELECT 1 FROM taller_state WHERE id = 1");
      return send(200,"text/plain","ok");
    }
    if (pool && !authorized(request)) {
      response.setHeader("WWW-Authenticate",'Basic realm="Taller Lopez", charset="UTF-8"');
      return send(401,"text/plain","Ingresa tu usuario y contraseña.");
    }
    if (path === "/api/mode" && method === "GET") return json(200,{shared:Boolean(pool)});
    if (path === "/api/state" && pool && method === "GET") {
      const result = await pool.query("SELECT revision, data FROM taller_state WHERE id = 1");
      return json(200,result.rows[0]);
    }
    if (path === "/api/state" && pool && method === "PUT") {
      if (!request.headers["content-type"]?.startsWith("application/json")) return json(415,{error:"Contenido no admitido"});
      const payload = await readBody(request);
      if (!payload || !valid(payload)) return json(400,{error:"Datos inválidos"});
      const result = await pool.query(
        "UPDATE taller_state SET data = $1, revision = revision + 1 WHERE id = 1 AND revision = $2 RETURNING revision",
        [JSON.stringify(payload.data),payload.revision]);
      return result.rowCount ? json(200,result.rows[0]) : json(409,{error:"Hay una versión más reciente"});
    }
    if ((path === "/" || path === "/index.html") && (method === "GET" || method === "HEAD")) return send(200,"text/html",index);
    return send(404,"text/plain","Not found");
  } catch (error) {
    if (!error.status) console.error("Error en el servicio",error.code ?? "desconocido");
    if (!response.destroyed) json(error.status ?? 503,{error:"No se pudo completar la solicitud"});
  }
});

async function start() {
  if (pool) {
    await pool.query("CREATE TABLE IF NOT EXISTS taller_state (id integer PRIMARY KEY CHECK (id = 1), revision integer NOT NULL DEFAULT 0, data jsonb)");
    await pool.query("INSERT INTO taller_state (id) VALUES (1) ON CONFLICT DO NOTHING");
  }
  server.listen(port,"0.0.0.0",() => console.log("Taller Lopez listening on port " + server.address().port));
}

start().catch(error => {
  console.error("No se pudo iniciar el servicio",error.code ?? "desconocido");
  process.exit(1);
});
