# Archon — Autonomous AI Research Agent

An autonomous AI agent that plans multi-step research tasks, executes them using web search, web scraping, Google Drive, and semantic search, then synthesizes answers with citations.

## Features

- **Autonomous Planning** — LLM creates and adapts multi-step research plans
- **4 Integrated Tools** — Web search, web scraping, Drive search, vector search
- **Google Drive Integration** — OAuth 2.0 connection, file ingestion, semantic search over documents
- **Real-time Streaming** — SSE-based event stream for live step-by-step execution
- **Production Hardened** — Zod validation, retries, circuit breaker, rate limiting, SSRF protection
- **State Machine** — Explicit agent state transitions with abort support
- **Structured Logging** — JSON logs with request IDs, run IDs, latency tracking

## Quick Start

```bash
# Install
npm install

# Configure
cp .env.example .env.local
# Edit .env.local with your API keys

# Develop
npm run dev

# Test
npm test

# Build
npm run build
```

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 (App Router) |
| Language | TypeScript (strict mode) |
| LLM | OpenAI GPT-4o-mini |
| Embeddings | OpenAI text-embedding-3-small |
| Validation | Zod v4 |
| Web Search | Serper.dev API |
| Web Scraping | Cheerio |
| Google Drive | googleapis + google-auth-library |
| Vector Store | Custom in-memory (pluggable interface) |
| UI | Tailwind CSS, Framer Motion, Radix UI |
| Testing | Vitest |
| CI | GitHub Actions |

## Architecture

```
src/
├── core/           # Agent loop, planner, executor
├── tools/          # Web search, scrape, Drive, vector search
├── services/       # LLM, Drive, vector store
├── types/          # Zod schemas + TypeScript types
├── lib/            # Config, logger, errors, utilities
├── components/     # React UI
└── app/api/        # API routes
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed design documentation.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start dev server |
| `npm run build` | Production build |
| `npm run start` | Start production server |
| `npm run test` | Run test suite |
| `npm run test:coverage` | Run tests with coverage |
| `npm run typecheck` | TypeScript type checking |
| `npm run lint` | ESLint |
| `npm run format` | Prettier formatting |

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — System design, directory structure, dependency flow
- [Agent Loop Design](docs/AGENT-LOOP-DESIGN.md) — State machine, safety mechanisms, event stream
- [Deployment](docs/DEPLOYMENT.md) — Environment setup, Docker, production recommendations

## Docker

```bash
docker compose up -d
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/agent` | POST | Execute agent task (SSE stream) |
| `/api/drive/auth` | GET | Get Google OAuth URL |
| `/api/drive/callback` | GET | Handle OAuth callback |
| `/api/drive/status` | GET | Connection status + vector stats |
| `/api/drive/files` | GET | List Drive files |
| `/api/drive/ingest` | POST | Ingest files (SSE stream) |
| `/api/health` | GET | Health check |

## License

MIT
