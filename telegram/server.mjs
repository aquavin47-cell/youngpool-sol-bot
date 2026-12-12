// server.mjs — server statis kecil (Node stdlib saja) untuk mini app
// paper-forward SOL CEPAT POOL SANGAT MUDA. Menyajikan telegram/index.html
// di "/" dan state bot di "/state.json".
// Jalankan dari folder bot:  node telegram/server.mjs
// Port default 8788 (TERPISAH dari mini app lain — jangan digabung).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, "..");
const PORT = Number(process.env.PORT || 8788);

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/" || url.pathname === "/index.html") {
    send(res, path.join(DIR, "index.html"), "text/html; charset=utf-8");
  } else if (url.pathname === "/state.json") {
    send(res, path.join(ROOT, "youngpool-sol-state.json"), "application/json; charset=utf-8");
  } else {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  }
});

function send(res, file, type) {
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    res.end(data);
  });
}

server.listen(PORT, "127.0.0.1", () => {
  console.log("mini app youngpool-sol jalan di http://127.0.0.1:" + PORT + "/");
});
