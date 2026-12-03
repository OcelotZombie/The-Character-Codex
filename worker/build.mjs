import { mkdir, readFile, writeFile } from "node:fs/promises";

const files = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/assets/codex-wordmark.webp": ["assets/codex-wordmark.webp", "image/webp"],
  "/assets/codex-emblem.webp": ["assets/codex-emblem.webp", "image/webp"]
};
const assets = {};
for (const [path, [file, type]] of Object.entries(files)) {
  const bytes = await readFile("dist/" + file);
  assets[path] = { type, body: bytes.toString(type.startsWith("text/") ? "utf8" : "base64") };
}
await mkdir("dist/server", { recursive: true });
const worker = await readFile("worker/index.mjs", "utf8");
await writeFile("dist/server/index.js", "const assets = " + JSON.stringify(assets) + ";\n" + worker);
