// Offline helper for the availability evidence table. It reads only the
// synthetic fixture passed in. It never inspects the host, and it never
// echoes supplied text: output is limited to the fixed names below,
// numeric versions and fixed status words.
export const components = ["node", "relay", "codex", "claude", "antigravity"] as const;
export const capabilities = [
  "nativeWake", "activeListening", "managedProcess", "sessionResume", "notification"
] as const;

// unknown: nothing was supplied. unavailable: checked and not present.
// malformed: something was supplied but cannot be reported safely.
type Status = "unknown" | "unavailable" | "malformed";
type Version = Status | `${number}.${number}.${number}${string}`;
type Flag = Status | "yes" | "no";

export interface CapabilityReport {
  versions: Record<typeof components[number], Version>;
  capabilities: Record<typeof capabilities[number], Flag>;
  // Unrecognized field names could identify someone, so only count them.
  ignoredFields: number;
}

// Accept an optional product name and label, as in "tool-cli 1.2.3" or
// "1.2.3 (Tool Name)", and discard both. Exactly three numeric parts, so
// an IPv4 address is never reported as a version.
const versionPattern =
  /^(?:[a-z][a-z-]{0,31} )?v?(\d{1,6}\.\d{1,6}\.\d{1,6}(?:-(?:alpha|beta|rc)(?:\.\d{1,4})?)?)(?: \([A-Za-z ]{1,32}\))?$/i;

function version(value: unknown): Version {
  if (value === undefined) return "unknown";
  if (value === null) return "unavailable";
  if (typeof value !== "string") return "malformed";
  const match = versionPattern.exec(value.trim());
  return match ? match[1]!.toLowerCase() as Version : "malformed";
}

function flag(value: unknown): Flag {
  if (value === undefined) return "unknown";
  if (value === null) return "unavailable";
  if (typeof value !== "boolean") return "malformed";
  return value ? "yes" : "no";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function section<Name extends string, Value>(
  value: unknown, names: readonly Name[], read: (field: unknown) => Value
) {
  // A missing or unavailable section applies to each of its fields. Any
  // other non-object is malformed throughout, never silently unknown.
  const fields = isRecord(value) ? value : undefined;
  const whole = value === undefined || value === null ? value : false;
  const result = Object.fromEntries(names.map(name => [
    name,
    fields ? read(Object.hasOwn(fields, name) ? fields[name] : undefined)
      : whole === false ? "malformed" : read(whole)
  ])) as Record<Name, Value>;
  const known = new Set<string>(names);
  const ignored = Object.keys(fields ?? {}).filter(name => !known.has(name)).length;
  return { result, ignored };
}

export function capabilityReport(fixture: unknown): CapabilityReport {
  // Fixed text only. An error must not repeat the rejected input.
  if (!isRecord(fixture)) throw new TypeError("Expected a capability fixture object.");
  const own = (name: string) => Object.hasOwn(fixture, name) ? fixture[name] : undefined;
  const versions = section(own("versions"), components, version);
  const flags = section(own("capabilities"), capabilities, flag);
  const extra = Object.keys(fixture)
    .filter(name => name !== "versions" && name !== "capabilities").length;
  return {
    versions: versions.result,
    capabilities: flags.result,
    ignoredFields: versions.ignored + flags.ignored + extra
  };
}

export function capabilityTable(report: CapabilityReport): string {
  return [
    "| Field | Reported |",
    "| --- | --- |",
    ...components.map(name => `| ${name} version | ${report.versions[name]} |`),
    ...capabilities.map(name => `| ${name} | ${report.capabilities[name]} |`),
    `| Ignored fields | ${report.ignoredFields} |`
  ].join("\n");
}
