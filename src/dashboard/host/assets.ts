import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

export type Asset = { type: string; body: Buffer; cache: string };

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json"
};
const maxFiles = 512;
const maxBytes = 64 * 1_048_576;
const modeTag = /<meta\s+name="agentrelay-mode"\s+content="[a-z]+"\s*\/?>/;
const notBuilt = "The dashboard is not built. Run `npm --prefix dashboard run build` first.";

// Reads the built dashboard once. Requests are answered from this table by
// exact path, so no request text ever reaches the file system. Links and
// anything else that is not a plain file are left out.
export function loadAssets(directory: string): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  let bytes = 0;
  function walk(folder: string, prefix: string) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const address = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path, address);
      if (!entry.isFile()) continue;
      const body = readFileSync(path);
      bytes += body.length;
      if (assets.size >= maxFiles || bytes > maxBytes) throw Error("The built dashboard is larger than the host serves.");
      assets.set(address, {
        body,
        type: types[extname(entry.name).toLowerCase()] ?? "application/octet-stream",
        // Vite names everything under assets/ after its content.
        cache: prefix === "/assets" ? "private, max-age=31536000, immutable" : "no-cache"
      });
    }
  }
  try {
    walk(directory, "");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw Error(notBuilt);
    throw error;
  }
  const page = assets.get("/index.html")?.body.toString("utf8");
  if (!page) throw Error(notBuilt);
  // The page picks its live client from this tag. Without it the page would
  // load the synthetic preview, so refuse to serve.
  if (!modeTag.test(page)) throw Error("The built dashboard has no agentrelay-mode tag.");
  const live: Asset = {
    body: Buffer.from(page.replace(modeTag, '<meta name="agentrelay-mode" content="live" />')),
    type: types[".html"]!,
    cache: "no-store"
  };
  assets.set("/index.html", live);
  assets.set("/", live);
  return assets;
}
