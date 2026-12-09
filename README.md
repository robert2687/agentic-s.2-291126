# Agentic Studio

**Turn an application brief into a working React project.** Agentic Studio is an AI-powered development workbench that uses a LangGraph pipeline to plan, design, build, and review applications, then gives you an editor, terminal, and live preview to continue the work.

## What you can do

- Generate a React application from a natural-language specification.
- Follow the generation stages, model progress, and verification results.
- Inspect and edit generated files in the code editor; run the app in the browser preview.
- Refine a project with follow-up instructions and review version history.
- Start from templates, import project files, or clone a GitHub repository.
- Configure the default model and individual agent prompts, models, and temperatures.

## How generation works

```mermaid
flowchart LR
    Brief --> Planner --> Director[Design Director] --> Architect
    Architect --> Components[Component Specialist]
    Components -->|Server data required| Backend[Backend Engineer]
    Components -->|Browser-only| Frontend[Frontend Engineer]
    Backend --> Frontend
    Frontend --> Build[Build Validator]
    Build -->|Compiler errors| Repair[Automated Repair]
    Repair --> Build
    Build -->|Compiled| Functional[Functional QA]
    Functional --> Visual[Visual QA]
    Visual --> Optimization[Optimization and release verdict]
```

## Requirements

- Node.js 22.12 or later (recommended) or a compatible Bun release.
- An API key for at least one supported model provider. Chromium is required for browser QA. Run `bunx playwright install chromium` to install it.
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

## Generation modes

| Mode | Models | Verification |
| --- | --- | --- |
| Fast | Prefer fast, qualified models | Build, desktop render and runtime smoke test |
| Professional | Qualified mid-tier and higher models | Desktop, tablet, and mobile, interactive user journeys, WCAG scans, visual review and one refinement by default |
| Premium | Highest-ranked qualified models | More user journeys, a higher visual threshold, and up to two refinements by default |

Model routing checks discovered IDs and separates image-capable stages from text-only requests. Selecting a model explicitly pins the generation agents to that model. Verification can use a separate suitable model. Auto keeps Professional and Premium fallbacks within the minimum capability tier for the stage and reports model changes in the agent stream. Build failures, failed tests, or unavailable verification keep the project available with a review status. The Tests tab distinguishes a current result from results for an earlier file snapshot.

Professional and Premium send screenshots to a configured vision provider. Chromium runs the bundled frontend in fresh, sandboxed browser contexts, blocks service workers and external requests, and tests identified user journeys through browser actions. Install Playwright’s supported Chromium build with `bunx playwright install chromium`, or set `STUDIO_QA_CHROMIUM` to an approved Chromium executable. On macOS, Studio can use Microsoft Edge if it is installed.

## AI providers, privacy, and cost controls

Open **Settings → AI Providers** to add and manage Groq, OpenRouter, Google Gemini, SambaNova, NVIDIA NIM, Cloudflare Workers AI, Cohere, Cerebras, SiliconFlow, OpenCode Zen, Kilo Gateway, Z.AI, Nous Research, Hyperbolic, OVHcloud AI Endpoints, Vercel AI Gateway, Ollama, LM Studio, and custom OpenAI-compatible endpoints. Anthropic and OpenAI remain supported. Provider-compatible adapters discover models from provider APIs when available; manual model IDs are a fallback, not proof that a model is available or free.

Set `STUDIO_PROVIDER_ENCRYPTION_KEY` to a secret of at least 32 characters before saving managed API keys. Keys are encrypted with AES-256-GCM in the server data directory and are never returned to the browser. Back up this key securely: managed credentials cannot be decrypted without it. Environment-configured keys remain server-only. Configure `.env` only on the server and never commit real credentials.

Free Only Mode is enabled by default. It routes only models explicitly marked zero-cost by provider pricing metadata and local Ollama/LM Studio models; trial, paid, and unknown-pricing models are excluded. It does not infer a provider's remaining quota. When disabled, the UI asks for confirmation before generation, refinement, and repair runs, and the server rejects billable-model requests without the matching consent flag. Providers may make multiple requests per run; usage and cost data are estimates or provider-reported values, not a billing guarantee. Provider quota and terms remain controlled by each provider.

Hosted providers are **not authorized to receive project prompts or source files until you opt in for that provider** in Settings. This applies to both environment and managed credentials. Local providers are treated as local inference and do not require hosted-data authorization. Provider tests and model discovery send connection metadata/model-list requests, not project code. Only use endpoints and providers you trust with the data you authorize.

The adapter set includes native integrations where request formats differ (Gemini, Cohere, NVIDIA, and Anthropic) and OpenAI-compatible integrations for the compatible gateways. Provider health and analytics are gathered from requests made by this server; analytics are in-memory and reset when the server restarts. Provider quota endpoints are not currently polled, so remaining quotas may be unavailable. No quota-evading retries or account creation are performed.

For local inference, run Ollama or LM Studio on the same machine as the Studio server and use its loopback endpoint. If Studio is inside a container, `127.0.0.1` refers to that container; configure an approved reachable local endpoint only where the server's network policy permits it.

Environment-based providers still require the per-provider project-data opt-in in Settings. Supported environment keys include `NVIDIA_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, and `OPENROUTER_API_KEY`. Auto may send an authorized run's inputs to multiple authorized providers during retries.

| Variable | Purpose |
| --- | --- |
| `MODEL_PLANNER`, `MODEL_DESIGNER`, `MODEL_ARCHITECT`, `MODEL_CODER`, `MODEL_PATCHER` | Preferred discovered model for a stage. |
| `STUDIO_MODEL_PRIORITIES` | JSON mapping of stage, role, or mode-and-stage to ordered provider-qualified IDs. For example, `{"premium.coder":["anthropic:claude-opus-5"],"vision":["nvidia:moonshotai/kimi-k3.1-pro"]}`. IDs must be available to the configured key. |
| `STUDIO_MODEL_CAPABILITIES` | JSON overrides for discovered models. Each value has a tier `0`–`2` and roles chosen from `reasoning`, `design`, `coding`, `structured`, and `vision`. |
| `STUDIO_MODEL_TIMEOUT_MS` | Baseline per-model timeout. Defaults to 75 seconds for Fast and 150 seconds for other modes, adjusted for observed latency. Professional Auto planning defaults to 45 seconds per attempt and a 90-second total budget. |
| `NVIDIA_REQUEST_TIMEOUT_MS` | Optional NVIDIA request timeout override in milliseconds. |
| `STUDIO_PROFESSIONAL_VISUAL_THRESHOLD`, `STUDIO_PREMIUM_VISUAL_THRESHOLD` | Visual score targets. Defaults are 75 and 87. |
| `STUDIO_PROFESSIONAL_REFINEMENTS`, `STUDIO_PREMIUM_REFINEMENTS` | Maximum QA refinements. Defaults are 1 and 2. |

Studio displays provider-reported token usage. A cost estimate appears when the provider supplies billing or model pricing data for the measured requests.

## Components and generated backends

The component specialist selects from bundled shadcn/Radix primitives, Tailwind, Lucide, Motion, and Recharts. The default catalog includes Studio implementations of patterns from React Bits, Magic UI and Aceternity UI. To add components you are licensed to distribute, set `STUDIO_COMPONENT_REGISTRY` to a local JSON object keyed by component ID. Each entry supplies `library`, `use`, `path` (a JSX or TSX file under `src/components/studio/`), `deps` (approved runtime packages), and `content`. Selected files and dependencies are included in the exported project.

When an application needs server-side persistence, the Backend Engineer creates a validated collection contract. The exported app includes a Node REST server with file-backed CRUD, validation, and error responses. Run `bun run build` then `bun run start` in the exported project, or use its Vite dev server. The Studio sandbox and browser QA use the same transaction logic with an isolated, in-memory store. Generated backends bind to loopback by default and provide application data APIs without account management or external integrations.

## Configuration

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port; defaults to `3000`. |
| `STUDIO_DATA_DIR` | Local Studio data directory; defaults to `.data`. |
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
bun test            # Run the unit and integration checks
STUDIO_TEST_BROWSER=1 bun test  # Also run the Chromium generation regression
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

- **No model provider is available:** set a supported provider API key in `.env`, then restart the server. Check provider status in **Settings**.
- **Generation is slow or times out:** Use **Auto · per-agent** to let the run reuse a fallback. Check for model overrides in **Agents** and **Settings**.
- **Live preview cannot start:** open **Settings → Run Diagnostics**. The browser needs `SharedArrayBuffer` and the `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers. Preserve these headers if using a reverse proxy.
- **The app is hosted on another origin:** set `APP_URL` or add the frontend origin to `CORS_ORIGIN`.

## Security

Provider and Supabase credentials belong in the server environment, not in client-side code or committed files. The app’s health endpoint reports provider configuration status without returning API keys.
