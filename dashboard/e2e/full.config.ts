import { config, evidence } from "./support/config";

// npm run e2e:full, every test. It takes too long for the CI job, so it is started by hand.
const [command, ...options] = process.argv.slice(2);
if (evidence && command === "test" && options.join(" ").replace(/^-c \S+/, "").replace(/ --workers=\d+/, "")) {
  // Every picture is replaced, so the pictures of a test that is left out would be lost.
  throw Error("Evidence needs every test. Only --workers can be added to DASHBOARD_EVIDENCE=1 npm run e2e:full.");
}
export default config({
  reporter: evidence ? [["list"], ["./support/reporter.ts"]] : "list",
  projects: [
    { name: "checks", testIgnore: "evidence.spec.ts" },
    // Needs the pictures of the checks. Left out otherwise, so an ordinary run changes no tracked file and skips nothing.
    ...evidence ? [{ name: "evidence", testMatch: "evidence.spec.ts", dependencies: ["checks"] }] : []
  ]
});
