import assert from "node:assert/strict";
import { test } from "node:test";
import {
  capabilities, capabilityReport, capabilityTable, components
} from "./capability-report.js";

const every = <Value>(names: readonly string[], value: Value) =>
  Object.fromEntries(names.map(name => [name, value]));

test("valid versions and flags are normalized without product labels", () => {
  const report = capabilityReport({
    versions: {
      node: "v24.19.0",
      relay: "0.1.0",
      codex: "codex-cli 0.179.0\n",
      claude: "2.1.0 (Synthetic Label)",
      antigravity: "1.6.2-RC.1"
    },
    capabilities: {
      nativeWake: false,
      activeListening: true,
      managedProcess: true,
      sessionResume: true,
      notification: false
    }
  });
  assert.deepEqual(report, {
    versions: {
      node: "24.19.0", relay: "0.1.0", codex: "0.179.0", claude: "2.1.0",
      antigravity: "1.6.2-rc.1"
    },
    capabilities: {
      nativeWake: "no", activeListening: "yes", managedProcess: "yes",
      sessionResume: "yes", notification: "no"
    },
    ignoredFields: 0
  });
  for (const [supplied, expected] of [
    ["0.179.0-alpha.3", "0.179.0-alpha.3"],
    ["1.0.0-beta", "1.0.0-beta"],
    ["26.1201.41126", "26.1201.41126"],
    [`${"a".repeat(32)} 1.2.3`, "1.2.3"],
    [`1.2.3 (${"a".repeat(32)})`, "1.2.3"]
  ]) {
    assert.equal(capabilityReport({ versions: { node: supplied } }).versions.node, expected);
  }
});

test("absent fields are unknown and never reported as unsupported", () => {
  const unknown = {
    versions: every(components, "unknown"),
    capabilities: every(capabilities, "unknown"),
    ignoredFields: 0
  };
  assert.deepEqual(capabilityReport({}), unknown);
  assert.deepEqual(capabilityReport({ versions: {}, capabilities: {} }), unknown);
  // Inherited values were not supplied by the fixture.
  assert.deepEqual(capabilityReport(Object.create({ versions: { node: "1.2.3" } })), unknown);
  assert.deepEqual(capabilityReport({
    versions: Object.create({ node: "1.2.3" }),
    capabilities: Object.create({ nativeWake: true })
  }), unknown);
});

test("unavailable is distinct from unknown and from a negative flag", () => {
  const report = capabilityReport({
    versions: { codex: null },
    capabilities: { nativeWake: null, notification: false }
  });
  assert.equal(report.versions.codex, "unavailable");
  assert.equal(report.versions.node, "unknown");
  assert.equal(report.capabilities.nativeWake, "unavailable");
  assert.equal(report.capabilities.notification, "no");
  assert.equal(report.capabilities.sessionResume, "unknown");
  assert.deepEqual(capabilityReport({ versions: null }).versions,
    every(components, "unavailable"));
});

test("malformed values are flagged without guessing", () => {
  for (const value of [
    "", " ", "latest", "24", "24.19", "1.2.3.4", "192.0.2.10", "1.2.3-dev", "1.2.3+build",
    "1.2.3 1.2.4", "tool\n1.2.3", "1234567.0.0", "1.2.3 (unclosed", "1990.01.02",
    "1.2.3-rc1", "1.2.3 (Tool 2)", "1.2.3 (/synthetic/path)", `1.2.3 (${"a".repeat(33)})`,
    `${"a".repeat(33)} 1.2.3`, 24, true, [], {}
  ]) {
    assert.equal(capabilityReport({ versions: { node: value } }).versions.node,
      "malformed", JSON.stringify(value));
  }
  for (const value of ["true", "yes", "", 0, 1, [], {}]) {
    assert.equal(capabilityReport({ capabilities: { nativeWake: value } }).capabilities.nativeWake,
      "malformed", JSON.stringify(value));
  }
  for (const value of ["1.2.3", 1, false, []]) {
    const report = capabilityReport({ versions: value, capabilities: value });
    assert.deepEqual(report.versions, every(components, "malformed"));
    assert.deepEqual(report.capabilities, every(capabilities, "malformed"));
  }
});

test("supplied identifiers never reach the report, table or errors", () => {
  const marker = "synthetic-identifier";
  const report = capabilityReport({
    [marker]: marker,
    versions: {
      [marker]: "1.2.3",
      node: `/synthetic/${marker}/node 24.19.0`,
      codex: `${marker} 0.179.0`,
      claude: `2.1.0 (${marker})`,
      relay: `0.1.0-${marker}`
    },
    capabilities: { [marker]: true, nativeWake: marker }
  });
  assert.equal(report.ignoredFields, 3);
  assert.equal(report.versions.node, "malformed");
  assert.equal(report.versions.codex, "0.179.0");
  assert.equal(report.versions.relay, "malformed");
  assert.doesNotMatch(JSON.stringify(report), new RegExp(marker));
  assert.doesNotMatch(capabilityTable(report), new RegExp(marker));
  for (const value of [marker, [marker], null, undefined, 1]) {
    assert.throws(() => capabilityReport(value),
      { name: "TypeError", message: "Expected a capability fixture object." });
  }
});

test("table lists every field in a stable order", () => {
  assert.equal(capabilityTable(capabilityReport({
    versions: { node: "v24.19.0", codex: null, claude: "latest" },
    capabilities: { activeListening: true, nativeWake: false }
  })), [
    "| Field | Reported |",
    "| --- | --- |",
    "| node version | 24.19.0 |",
    "| relay version | unknown |",
    "| codex version | unavailable |",
    "| claude version | malformed |",
    "| antigravity version | unknown |",
    "| nativeWake | no |",
    "| activeListening | yes |",
    "| managedProcess | unknown |",
    "| sessionResume | unknown |",
    "| notification | unknown |",
    "| Ignored fields | 0 |"
  ].join("\n"));
});
