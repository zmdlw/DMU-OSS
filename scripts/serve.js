#!/usr/bin/env node
/**
 * 설치할 것 없이 바로 실행하는 작은 웹 서버
 * 실행: npm start  (또는 node scripts/serve.js [포트])
 * 브라우저가 자동으로 열려요. 끄려면 터미널에서 Ctrl + C
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.argv[2] || process.env.PORT || 8080);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    res.writeHead(400).end("Bad Request");
    return;
  }
  if (urlPath.endsWith("/")) urlPath += "index.html";

  // 저장소 폴더 밖이나 .git 같은 숨김 파일은 보여주지 않음
  const file = path.resolve(ROOT, "." + urlPath);
  const rel = path.relative(ROOT, file);
  if (rel.startsWith("..") || path.isAbsolute(rel) || rel.split(path.sep).some((p) => p.startsWith("."))) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("파일을 찾을 수 없어요: " + urlPath);
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" });
    res.end(data);
  });
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`${PORT}번 포트를 이미 쓰고 있어요. 다른 번호로 실행해 보세요: node scripts/serve.js ${PORT + 1}`);
  } else {
    console.error(err.message);
  }
  process.exit(1);
});

server.listen(PORT, "127.0.0.1", () => {
  const url = `http://localhost:${PORT}`;
  console.log(`📅 DMU 학기 캘린더 생성기 실행 중 → ${url}`);
  console.log("끄려면 Ctrl + C");
  if (process.env.NO_OPEN) return;
  const cmd = process.platform === "win32" ? `start "" "${url}"`
    : process.platform === "darwin" ? `open "${url}"`
    : `xdg-open "${url}"`;
  exec(cmd, () => {}); // 브라우저가 안 열려도 주소를 직접 열면 됨
});
