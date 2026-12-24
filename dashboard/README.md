# AR4 dashboard starter

Node 24.19.0 on Windows or macOS. From the repository root run

```sh
npm --prefix dashboard ci --ignore-scripts
npm --prefix dashboard run preview
```

Open http://127.0.0.1:4173 and stop with Ctrl+C. The starter only selects
synthetic fixtures. The four designs and live service are #21 deliverables.

From dashboard/ verify with

```sh
npm run build
npm test
npm exec -- playwright install chromium --only-shell
npm run e2e
```

Stop any preview first. Keep the Playwright browser cache outside tracked
files. The tests start an isolated loopback preview on port 4173. Set
`DASHBOARD_E2E_PORT` for another port.

`npm run e2e` is a smoke set of about half a minute, and the only browser test
in CI. `npm run e2e:full` checks every design, scenario and size. Start it by
hand after a change to the page. [The evidence](../docs/ar4/evidence/README.md)
says what each covers, how long the full run takes and when it last passed.

## Live page

The same build is also the live page. The workspace service serves it and sets
the `agentrelay-mode` tag of `index.html` to `live`. The page then loads
`src/live/` and never the fixtures. A preview never loads `src/live/transport.ts`.

Signing in needs the link that the dashboard command prints in the terminal.
Each link works once. After an expired session or a restart of the service, run
that command again, with `--link` if the service is still running. An open tab
accepts the new link too. While the service does not answer, the last view stays
visible, marked as old, and no action can be sent.
