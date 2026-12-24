import { config, evidence } from "./e2e/support/config";

// npm run e2e, the small run for every change and for CI. It takes only the tests
// with the tag @smoke. npm run e2e:full takes all of them, see e2e/full.config.ts.
if (evidence) throw Error("Evidence needs every test. Use DASHBOARD_EVIDENCE=1 npm run e2e:full.");
export default config({ projects: [{ name: "smoke", grep: /@smoke/ }] });
