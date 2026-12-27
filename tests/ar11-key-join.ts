// The command `coordinate.js join` with the option --name turned on, which only a test can do. See
// guestsKeepKeys in src/dashboard/text/guest.ts.
import { runGuest } from "../src/dashboard/text/guest.js";

await runGuest(process.argv.slice(2), { names: true });
process.exit();
