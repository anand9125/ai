# Architecture

## Directory Structure

```
src/
├── app/                    # Next.js App Router (pages + API routes)
│   ├── api/
│   │   ├── agent/          # POST — SSE agent execution
│   │   ├── drive/          # OAuth, files, ingestion, status
│   │   └── health/         # GET — health check
│   ├── drive/callback/     # OAuth callback page
│   ├── globals.css
│   ├── layout.tsx          # Root layout + ToastProvider
│   └── page.tsx            # Main application page
│
├── core/                   # Agent core logic
│   ├── agent.ts            # State-machine agent loop
│   ├── planner.ts          # LLM-based planning & synthesis
│   └── executor.ts         # Tool execution with timeouts
│
├── tools/                  # Isolated tool implementations
│   ├── registry.ts         # Dynamic tool registry
│   ├── web-search.ts       # Serper API integration
│   ├── web-scrape.ts       # Cheerio-based scraping + SSRF protection
│   ├── drive-search.ts     # Google Drive file search
│   └── vector-search.ts    # Semantic similarity search
│
├── services/               # External service integrations
│   ├── llm/client.ts       # OpenAI with retries + circuit breaker
│   ├── drive/
│   │   ├── auth.ts         # OAuth 2.0 flow + token management
│   │   ├── client.ts       # Drive API client
│   │   └── ingest.ts       # File ingestion pipeline
│   └── vector/store.ts     # Per-user vector store (IVectorStore, getVectorStore(userId))
│
├── types/                  # Shared Zod schemas + TypeScript types
│   └── index.ts
│
├── lib/                    # Shared utilities & infrastructure
│   ├── config.ts           # Zod-validated environment config
│   ├── logger.ts           # Structured JSON logger
│   ├── errors.ts           # Error class hierarchy
│   ├── rate-limit.ts       # In-memory rate limiter
│   ├── api-utils.ts        # API middleware (SSE, validation, logging)
│   └── utils.ts            # General utilities
│
├── components/             # React UI components
│   ├── agent-input.tsx
│   ├── agent-result.tsx
│   ├── agent-state-badge.tsx
│   ├── drive-panel.tsx
│   ├── navbar.tsx
│   ├── step-viewer.tsx
│   ├── toast.tsx
│   └── ui/button.tsx
│
└── __tests__/              # Unit tests (Vitest)
```

## Design Principles

### Separation of Concerns

- **core/** — Pure agent logic, no I/O details
- **tools/** — Each tool is self-contained with its own Zod validation
- **services/** — External integrations isolated behind interfaces
- **lib/** — Cross-cutting infrastructure (logging, config, errors)
- **types/** — Single source of truth for all shared types

### Dependency Flow

```
API Routes → core/ → tools/registry → tools/*
                  → planner (services/llm)
                  → executor → tools/*
                                  ↓
                            services/drive, services/vector
                                  ↓
                            services/llm (embeddings)
```

No circular dependencies. Dependencies flow downward only.

### Error Hierarchy

```
AppError (base)
├── ConfigError
├── LLMError
│   ├── LLMRateLimitError
│   └── LLMParseError
├── ToolError
│   ├── ToolNotFoundError
│   ├── ToolTimeoutError
│   └── ToolValidationError
├── DriveError
│   └── DriveAuthError
├── VectorStoreError
├── ValidationError
├── RateLimitError
└── AgentError
    └── AgentAbortedError
```

### Observability

Every major operation includes:
- Structured log entries (JSON in production, colored in dev)
- Request IDs propagated through API → agent → tools
- Agent run IDs for correlating all steps in a single execution
- Duration tracking at every level (API, agent, tool)

### Security Layers

1. **Input validation** — Zod schemas on all API endpoints
2. **SSRF protection** — URL allowlist in web scraper (blocks localhost, internal IPs, metadata endpoints)
3. **Rate limiting** — In-memory per-IP rate limiter on agent endpoint
4. **OAuth tokens** — Stored per user in `Account` table; Drive client scoped by session
5. **Tool validation** — Hallucinated tool names caught before execution
6. **Session-based auth** — All agent, history, and Drive APIs require a valid session; data scoped by `userId`
7. **Per-user vector store** — Ingested documents stored under `.data/vectors/{userId}.json`; `vector_search` and Drive ingest only access the current user's store
