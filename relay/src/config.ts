// The configuration of the relay from its environment. Each value has one right form, and an
// unknown name is a fault, because it may be a misspelt one. The errors name the variable and
// never its value.
import { isIP } from "node:net";
import { checkOptions, OptionError } from "./core.js";
import { httpLimits } from "./limits.js";
import type { RelayOptions } from "./server.js";

export type Environment = Readonly<Record<string, string | undefined>>;
export type Config = Pick<RelayOptions, "name" | "rooms" | "page" | "behindProxy"> & { port: number; host: string };

const prefix = "AGENTRELAY_RELAY_";
const known = ["NAME", "ROOMS", "PAGE", "PAGE_ORIGIN", "BEHIND_PROXY", "HOST"].map(name => prefix + name);

const wrong = (text: string) => new OptionError(text);

function valueOf(env: Environment, name: string): string {
  const value = env[prefix + name];
  if (!value) throw wrong(`${prefix}${name} is missing.`);
  return value;
}

export function readNameAndRooms(env: Environment) {
  for (const name of Object.keys(env)) {
    if (name.startsWith(prefix) && !known.includes(name)) throw wrong(`A name that begins with ${prefix} is no setting of the relay.`);
  }
  const name = valueOf(env, "NAME");
  const rooms = valueOf(env, "ROOMS").split(",");
  checkOptions({ name, rooms, origin: `https://${name}` });
  return { name, rooms };
}

export function readConfig(env: Environment): Config {
  const { name, rooms } = readNameAndRooms(env);
  const folder = env[`${prefix}PAGE`];
  const origin = env[`${prefix}PAGE_ORIGIN`];
  if (Boolean(folder) === Boolean(origin)) throw wrong(`Exactly one of ${prefix}PAGE and ${prefix}PAGE_ORIGIN must be set.`);
  if (origin && !origin.startsWith("https://")) throw wrong(`${prefix}PAGE_ORIGIN must begin with https://.`);
  if (origin) checkOptions({ name, rooms, origin });

  const proxy = env[`${prefix}BEHIND_PROXY`] ?? "no";
  if (proxy !== "yes" && proxy !== "no") throw wrong(`${prefix}BEHIND_PROXY must be yes or no.`);
  const host = env[`${prefix}HOST`] ?? "127.0.0.1";
  if (isIP(host) === 0) throw wrong(`${prefix}HOST must be an IP address.`);
  const port = env.PORT ?? "";
  if (!/^(0|[1-9][0-9]{0,4})$/.test(port) || Number(port) > 65_535) throw wrong("PORT must be a number from 0 to 65535.");
  return { name, rooms, page: folder ? { folder } : { origin: origin! }, behindProxy: proxy === "yes", port: Number(port), host };
}

// With fewer files than connections the system drops new ones before they reach the program. The
// relay would be deaf then and could not log it. False when the limit cannot be told.
export function enoughFiles(limit: unknown): boolean {
  if (limit === "unlimited") return true;
  if (typeof limit !== "number") return false;
  if (!(limit >= httpLimits.openFiles)) throw wrong(`The system must let the relay open at least ${httpLimits.openFiles} files.`);
  return true;
}

// What may be told about an error at the start: its text if it is ours, else the system's code.
export function tellable(error: unknown): string {
  if (error instanceof OptionError) return error.message;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === "string" && /^[A-Z_0-9]+$/.test(code) ? `The system said ${code}.` : "The cause is not shown, because it may hold a value.";
}
