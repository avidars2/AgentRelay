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
files. The smoke test starts an isolated loopback preview on port 4173.
