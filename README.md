# Agentic Studio

**Turn an application brief into a working React project.** Agentic Studio is an AI-powered development workbench that uses a five-agent LangGraph pipeline to plan, design, architect, generate, and verify applications, then gives you an editor, terminal, and live preview to continue the work.

## What you can do

- Generate a React application from a natural-language specification.
- Follow the Planner → Designer → Architect → Coder workflow, with a Patcher agent for build-error recovery.
- Inspect and edit generated files in the code editor; run the app in the browser preview.
- Refine a project with follow-up instructions and review version history.
- Start from templates, import project files, or clone a GitHub repository.
- Configure the default model and individual agent prompts, models, and temperatures.

## How generation works

```mermaid
flowchart LR
    P[Application brief] --> PM[Planner · requirements]
    PM --> DS[Designer · design system]
    DS --> AR[Architect · files and types]
    AR --> CD[Coder · implementation]
    CD --> BV[Bundle and verify]
    BV -->|Build issue| FX[Patcher · targeted repair]
    FX --> BV
    BV --> PV[Editor and live preview]
```

## Requirements

- Node.js 22.12 or later (recommended) or a compatible Bun release.
- An API key for at least one supported model provider: NVIDIA NIM or Google Gemini.
- A modern Chromium-based browser for the full WebContainer preview. WebContainers require `SharedArrayBuffer` and cross-origin isolation; Agentic Studio configures COOP/COEP headers for its local Vite server.

## Quick start

```bash
git clone https://github.com/robert2687/agentic-s.2-291126.git
cd agentic-s.2-291126
bun install
cp .env.example .env
```

Add at least one provider key to `.env`, then start the app:

```dotenv
# NVIDIA NIM
NVIDIA_API_KEY=your_nvidia_api_key

# Or Google Gemini
# GEMINI_API_KEY=your_gemini_api_key
```

```bash
bun run dev
```

Open [http://localhost:3000](http://localhost:3000). `npm install` and `npm run dev` are also supported.

The server loads `.env.development.local` and `.env`. Keep API keys in the server environment; they are not sent to the browser. Do not commit `.env`.

## Model configuration

Agentic Studio supports NVIDIA NIM and Gemini. The default **Auto · per-agent** mode uses each pipeline agent's configured model; agents set to Auto use their provider-aware server default. If a request times out, Auto tries an alternate model and reuses that fallback for later calls to the same model in the run. Image requests use a separate fallback so they retain vision support. Configure individual models in **Agents**, or choose one model for the whole pipeline in **Settings** or the generation screen. With NVIDIA configured and no model override, the server default is **Nemotron 3.5 Bolt E4B** (`nvidia/nemotron-3.5-bolt-e4b`) for text requests. Auto routes image requests from this text model to a vision-capable model.

Optional model settings:

| Variable | Purpose |
| --- | --- |
| `NVIDIA_MODEL` | Default NVIDIA model ID, for example `stepfun-ai/step-5-preview`. |
| `GEMINI_MODEL` | Default Gemini model ID. |
| `MODEL_PLANNER` | Override the Planner model. |
| `MODEL_DESIGNER` | Override the Designer model. |
| `MODEL_ARCHITECT` | Override the Architect model. |
| `MODEL_CODER` | Override the Coder model. |
| `MODEL_PATCHER` | Override the Patcher model. |
| `NVIDIA_REQUEST_TIMEOUT_MS` | NVIDIA request timeout in milliseconds; defaults to 120000. |

Model IDs can be provider-qualified, such as `nvidia:stepfun-ai/step-5-preview`. `GEMINI_API_KEY` and `NVIDIA_API_KEY` are read only by the server.

## Configuration

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port; defaults to `3000`. |
| `STUDIO_HOST` | Bind address; defaults to `127.0.0.1`. Non-loopback addresses require configured accounts. |
| `STUDIO_USERS` | Production-only JSON object mapping usernames to passwords of at least 16 characters. |
| `STUDIO_TRUST_PROXY` | Number of trusted reverse proxy hops; defaults to `0`. |
| `CORS_ORIGIN` | Comma-separated allowed browser origins when hosting the API separately. |
| `APP_URL` | Additional allowed application origin. |
| `SUPABASE_URL` | Enables optional Supabase project persistence when used with a server-side secret. |
| `SUPABASE_SECRET_KEY` | Supabase server-side secret key. Alternatively, `SUPABASE_SERVICE_ROLE_KEY` is accepted. |

Without Supabase credentials, projects and agent configuration are stored locally in `.data/studio.json`. With Supabase enabled, project state is synced to the `agentic_projects` table. A compatible table can be created with:

```sql
create table public.agentic_projects (
  id text primary key,
  name text not null,
  status text,
  state jsonb not null,
  updated_at timestamptz not null default now()
);
```

Keep Supabase secret and service-role keys server-side; never expose them in frontend code.

### Shared deployments

Build the frontend and run the Express production server behind an HTTPS reverse proxy. Set `STUDIO_USERS` to a JSON object such as `{"alice":"REPLACE_WITH_A_UNIQUE_PASSWORD","bob":"REPLACE_WITH_ANOTHER_PASSWORD"}` using your deployment's secret configuration. Set `STUDIO_TRUST_PROXY` to the number of proxies you operate and have the proxy preserve the public Host and forward the original protocol. Set `STUDIO_HOST=0.0.0.0` only when the proxy needs to reach Studio on another interface.

The browser prompts users to sign in. Projects and agent settings are stored per account. Model pipeline requests are rate limited per account. Existing single-user projects remain in the local workspace. Export them as ZIPs and import them into an account to move the project files. Use separate browser profiles when switching accounts on the same machine.

### Project saves

Edits, snapshots, and deletions are queued in this browser when the API is unavailable. Studio retries on reconnect or when the tab regains focus. If a project changed on the server while you were editing, Studio keeps that version and saves your edits as a recovered project. A pending delete keeps the project if it changed on the server. Studio shows a warning if the browser cannot store a pending change.

Token totals come from provider responses and can be partial. The workbench shows whether usage or pricing is unavailable.

## Development

```bash
bun run dev         # Start the app with Vite middleware and hot reload
bun run typecheck   # Run TypeScript checks
bun test            # Run the project sync, account, and usage tests
bun run lint        # Run the TypeScript checks
bun run build       # Build the production frontend
bun run start       # Serve the production build and API (run build first)
bun run preview     # Preview the Vite frontend bundle
```

The development and production servers serve both the API and frontend. `preview` starts Vite's frontend-only preview server. The listed commands can also be run with npm.

### Project layout

```text
src/                  React workbench, components, state, and browser runtime
server/               Express API, LangGraph agents, model providers, and bundler
shared/               Shared schemas and TypeScript types
.env.example          Environment variable template
```

## Troubleshooting

- **No model provider is available:** set `NVIDIA_API_KEY` or `GEMINI_API_KEY` in `.env`, then restart the server. Check provider status in **Settings**.
- **Generation is slow or times out:** Use **Auto · per-agent** to let the run reuse a fallback. Check for model overrides in **Agents** and **Settings**.
- **Live preview cannot start:** open **Settings → Run Diagnostics**. The browser needs `SharedArrayBuffer` and the `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers. Preserve these headers if using a reverse proxy.
- **The app is hosted on another origin:** set `APP_URL` or add the frontend origin to `CORS_ORIGIN`.

## Security

Provider and Supabase credentials belong in the server environment, not in client-side code or committed files. The app’s health endpoint reports provider configuration status without returning API keys.
