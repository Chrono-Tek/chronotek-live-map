# Chronotek Live Command Map

Chronotek Live Command Map is an open-source, read-only `agent.read` operational command-and-control starter app. It shows how Chronotek Pro’s structured workforce data can drive a live supervisor map through Chronotek’s MCP server at [https://admin.mychronotek.com/mcp](https://admin.mychronotek.com/mcp).

Source: [https://github.com/Chrono-Tek/chronotek-live-map](https://github.com/Chrono-Tek/chronotek-live-map)

The app is meant for Chronotek customers, administrators, and supervisors who want a calm real-time view of jobsites, crews, and exceptions. It never writes back to Chronotek.

## What you can do

- **MapLibre GL command map** on a full-viewport dark basemap, with schematic in-fence crew slots instead of raw GPS breadcrumbs
- **Six server-side CEP detectors** for downstream shift risk, bench ranking, GPS miss clusters, silent `*Open Schedule` / `*Any Employee` gaps, forgotten clock-outs, and travel or break-compliance aging
- **Investigative Lenses** for Command, Coverage Radar, GPS & Geofence, Travel & Routes, Overtime & Hours, and Break Compliance
- **Workday Scrubber** to replay earlier hours of the selected workday
- **Deep Inspector** for a selected jobsite, person, shift, or travel arc
- **Legend** that explains the map colors, travel arcs, tracking rings, and GPS accuracy halos
- **First-time walkthrough** with a four-stop spotlight tour and a quiet-hours scrubber hint
- **Privacy-by-design BFF** that strips financial, phone, payroll, address, and raw coordinate detail before anything reaches the browser

## Architecture

- **Next.js App Router** serves the sign-in surface, the command map, and the backend-for-frontend routes
- **OAuth 2.0 PKCE** and **Device Code** sign-in keep Chronotek tokens in an encrypted server-side session. The browser only stores a tiny HttpOnly session-ID cookie, and JavaScript never sees access tokens
- **BFF routes** call Chronotek MCP, apply tiered caching, run the CEP detectors, and return a privacy-stripped snapshot
- **MapLibre GL** renders jobsites, schematic crew slots, travel arcs, geofence rings, and accuracy halos from that snapshot

Phase 1 proves the Chronotek session. Phase 2 opens the live command map on that same read-only session.

## Local setup

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). A full Chronotek sign-in needs a public HTTPS origin that Chronotek can redirect back to, so local development is best for UI work and the deployed HTTPS app is best for a live session.

Useful scripts:

```bash
npm test
npm run typecheck
npm run build
```

## Environment variables

Copy `.env.example` if you want a local starting point. None of these values are required for the UI to boot, and none of them should contain a real secret in git.

| Variable | Required | Example | Purpose |
| --- | --- | --- | --- |
| `APP_ORIGIN` | Optional | `https://your-app.example.com` | Public origin when host headers are rewritten to an internal address |
| `CHRONOTEK_OAUTH_CLIENT_ID` | Optional | `chronotek-grok` | OAuth client ID. Defaults to the public PKCE client `chronotek-grok`. Set to `cimd` to use this app’s published metadata document |
| `TOKEN_ENCRYPTION_KEY` | Optional | `replace-with-32-byte-local-dev-key` | Key material for the encrypted server-side session payload. When unset, the server derives a deployment-wide key from stable environment values |
| `SESSION_STORE_DIR` | Optional | `/tmp/chronotek-live-map-sessions` | Directory for encrypted session files. Defaults to `chronotek-live-map-sessions` under the OS temp directory |

Published hosts may also inject a public hostname such as `VITE_PUBLIC_HOSTNAME`. Do not commit `.env` files.

## Customize with your AI agent

Fork this starter and ask your AI agent to adapt it for your Chronotek company. Good first requests:

- Change the lens names or the Action Queue wording for your supervisors
- Add a company-specific detector on top of the existing CEP rules
- Restyle the dark-glass HUD while keeping the read-only `agent.read` boundary
- Keep privacy stripping in the BFF so names, pay, phones, and raw GPS never leak into the browser

Keep the Chronotek session server-side, keep the map read-only, and treat this repo as a starting point rather than a payroll or dispatch system.

## License

This project is released under the MIT License. See [LICENSE](LICENSE).
