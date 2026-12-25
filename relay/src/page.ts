// The built page. It is read once, at the start, and is served from memory by exact path. So no
// text of a request ever reaches the file system. prepare.ts writes the same files for a host
// that serves files only.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { OptionError } from "./core.js";

export type PageFile = { type: string; body: Buffer; cache: string };
export type PageOptions = {
  // As in the core. Both are checked before they come here.
  name: string;
  rooms: readonly string[];
  // False only for tests on this computer, where the page comes over http.
  secure: boolean;
};

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json"
};
const mostFiles = 512;
const mostBytes = 64 * 1_048_576;
const modeTag = /<meta\s+name="agentrelay-mode"\s+content="[a-z]+"\s*\/?>/g;

const policy = ({ name, secure }: PageOptions) => [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'", "font-src 'self'", "worker-src 'none'",
  `connect-src ${secure ? "wss" : "ws"}://${name}`, "manifest-src 'self'", "base-uri 'none'", "form-action 'none'"
].join("; ");

// For every file of the page. A tag in the page cannot forbid frames, so only the header does.
export function pageHeaders(options: PageOptions): [string, string][] {
  return [
    ["Content-Security-Policy", `${policy(options)}; frame-ancestors 'none'`],
    ["X-Frame-Options", "DENY"],
    ["X-Content-Type-Options", "nosniff"],
    ["Referrer-Policy", "no-referrer"],
    ["Cross-Origin-Opener-Policy", "same-origin"],
    ["Cross-Origin-Resource-Policy", "same-origin"],
    ...(options.secure ? [["Strict-Transport-Security", "max-age=31536000"] as [string, string]] : [])
  ];
}

// The keys are the targets of requests. The errors name no path.
export function loadPage(folder: string, options: PageOptions): Map<string, PageFile> {
  const found: { path: string; target: string; type: string; cache: string }[] = [];
  let bytes = 0;
  const walk = (from: string, prefix: string) => {
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      // What an operating system or an editor leaves behind.
      if (entry.name.startsWith(".")) continue;
      // Such a name is the same in an address, without any encoding.
      if (!/^[A-Za-z0-9._-]+$/.test(entry.name)) throw new OptionError("The folder of the page holds a name that is not served.");
      const path = join(from, entry.name);
      if (entry.isDirectory()) {
        walk(path, `${prefix}/${entry.name}`);
        continue;
      }
      // A link could lead out of the folder.
      if (!entry.isFile()) throw new OptionError("The folder of the page holds a link or something else that is no plain file.");
      const type = types[extname(entry.name)];
      if (!type) throw new OptionError("The folder of the page holds a kind of file that is not served.");
      bytes += lstatSync(path).size;
      if (found.length >= mostFiles || bytes > mostBytes) throw new OptionError("The page is larger than the relay serves.");
      // The build names what lies directly in assets/ after its content. A folder below it would be
      // copied as it is.
      found.push({ path, target: `${prefix}/${entry.name}`, type, cache: prefix === "/assets" ? "private, max-age=31536000, immutable" : "no-store" });
    }
  };
  walk(folder, "");
  // Only now, so that nothing of a folder that is too large comes into memory.
  const files = new Map(found.map(({ path, target, type, cache }): [string, PageFile] => [target, { type, cache, body: readFileSync(path) }]));
  const index = files.get("/index.html");
  if (!index) throw new OptionError("The folder holds no built page.");
  // It has one address.
  files.delete("/index.html");
  files.set("/", { ...index, body: Buffer.from(remotePage(index.body.toString("utf8"), options)) });
  return files;
}

// The page picks the way to its service from these tags. Name and ids have only letters, digits
// and . : - _ so nothing in them can end a tag.
function remotePage(text: string, options: PageOptions): string {
  if (text.match(modeTag)?.length !== 1 || text.split("<head>").length !== 2 || text.includes("agentrelay-relay")) {
    throw new OptionError("The page is no fresh build of the dashboard.");
  }
  const tag = (name: string, content: string) => `<meta name="${name}" content="${content}" />`;
  return text
    .replace("<head>", () => `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy(options)}" />`)
    .replace(modeTag, () => [
      tag("agentrelay-mode", "live"),
      tag("agentrelay-relay", `${options.secure ? "wss" : "ws"}://${options.name}`),
      tag("agentrelay-workspace", options.rooms.join(" "))
    ].join("\n    "));
}
