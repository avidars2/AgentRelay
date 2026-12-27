// Loaded first in a client that a test starts, see withVault() in ar11-key-store.ts. The module
// of the credential store is replaced by one with the stand-in in the folder of ?folder=.
import { registerHooks } from "node:module";

const folder = new URL(import.meta.url).searchParams.get("folder")!;
const standIn = new URL("./ar11-key-store.js", import.meta.url).href;
registerHooks({
  load(url, context, next) {
    const path = new URL(url);
    if (path.protocol !== "file:" || path.search !== "" || !path.pathname.endsWith("/dist/src/dashboard/devices/credentials.js")) return next(url, context);
    return { format: "module", shortCircuit: true, source: `
      export * from ${JSON.stringify(url + "?real")};
      import { folderStore } from ${JSON.stringify(standIn)};
      export const platformCredentialStore = () => folderStore(${JSON.stringify(folder)});` };
  }
});
