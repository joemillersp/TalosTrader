# TalosTrader client

The React and TypeScript client for the local paper-trading workspace.
See the [repository README](../README.md) for setup, the API, tests and limitations.

```sh
npm ci
npm run dev
```

The API must be running on `http://127.0.0.1:5151`. Open the client at
`http://127.0.0.1:5173`. Run `npm run lint`, `npm run build` and
`npm run test:e2e` to verify changes. Playwright starts isolated test servers;
install its browser first with `npx playwright install chromium`.
