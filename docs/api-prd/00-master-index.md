# API PRD — God Analyzer Beta

> Audience: Claude Opus 5 (max thinking). Treat the entire `docs/api-prd/` tree as one document.
> Fidelity rule: every claim about existing code names the exact file path. Every contract maps to an interface the new system must respect without modifying the base layer.
> Scope: produce a PRD that yields an API which orchestrates the existing scanner, proxy rotation, and WhatsApp CDP bridge as base components — nothing else.

---

## What this PRD produces

A **layered modular monolith** that wraps the existing base system and exposes it through an API surface. Two orthogonal concerns layered on top of the base system:

1. An **event-driven spine** that turns raw scrape output into a typed event stream.
2. **Pluggable computation layers** (spreads, volume, merchant targeting) that subscribe to event channels and emit derived events.

The base features are unchanged. The PRD describes an additive shell, not a rewrite.

---

## The 0-modification guarantee

The base system is **frozen**. This PRD must never propose edits to:

- `src/skills/scrape.js` — Binance P2P DOM extractor.
- `src/skills/proxy.js` — SOCKS5 rotation over 12 VPN ports.
- `src/skills/whatsapp.js` — WhatsApp Web CDP bridge on port 9222.
- `src/skills/browser.js` — Playwright launcher (CDP + headless).
- `src/skills/navigate.js`, `src/skills/filter.js`, `src/skills/paginate.js` — page interaction primitives used by the scraper.
- `src/skills/velocity.js` — delta computation between two snapshots.
- `src/skills/liquidity.js`, `src/skills/fee.js`, `src/skills/profit.js`, `src/skills/conversion.js` — pure-function analytics.
- `src/agents/scanAgent.js`, `src/agents/fastScanAgent.js` — the two scanner entry points.
- `src/orchestrators/main.js`, `src/orchestrators/godMode.js`, `src/orchestrators/normalP2P.js`, `src/orchestrators/blockTrade.js`, `src/orchestrators/strategy.js` — current cycle drivers.
- `src/skills/storage.js` schema for `snapshots` and `ads` tables (only additive migrations allowed, never destructive).
- `src/skills/domCleaner.js` — WhatsApp DOM stripper.
- `src/skills/logger.js` — Winston logger.
- `src/config/urls.js` — Binance URL templates.

Anything that needs adaptation uses **adapters** placed in new directories. The adapter is the seam. The base is the source of truth.

---

## Document map

Read these in order. Each file builds on the previous one.

| File | Purpose | Build on |
| --- | --- | --- |
| `00-master-index.md` | This file. Scope, guarantee, navigation. | — |
| `01-base-features-contract.md` | Exact surface of the three frozen components: scanner, proxy, WhatsApp CDP. | base code |
| `02-layered-architecture.md` | Modular monolith topology, module boundaries, dependency direction. | `01` |
| `03-event-bus-spec.md` | Event schemas, channel taxonomy, pub/sub contract, ordering guarantees. | `01`, `02` |
| `04-sqlite-restructuring.md` | Event-sourced schema, point-in-time snapshot queries, migration plan. | `01`, `03` |
| `05-modules-spec.md` | Per-layer module contracts: spreads, volume, merchant targeting, plus the WhatsApp bridge as a sink module. | `02`, `03`, `04` |
| `06-orchestrator-api-surface.md` | HTTP/WS API, lifecycle, idempotency, observability, the 0-modification checklist. | all above |

---

## Vocabulary used across the docs

- **Base feature** — a component that already exists and works. Treated as a tool, never edited.
- **Adapter** — the only place new code is allowed to touch base code. Wraps the base function/skill, emits events on the bus, persists side-effects through the storage module.
- **Event** — an immutable fact emitted onto the bus. Carries a typed payload, an emitter id, a monotonic sequence number, and a wall-clock timestamp.
- **Channel** — a named pub/sub topic. Channels are static, declared at boot.
- **Layer** — a vertical slice of the modular monolith (e.g., `spreads`, `volume`, `merchant-targeting`, `whatsapp-bridge`). Each layer is a set of modules that consume from one or more channels and produce to one or more channels.
- **Module** — the smallest unit inside a layer. One responsibility, one event schema in, one event schema out (or none).
- **Snapshot query** — a point-in-time reconstruction of derived state from the event log + projection tables. SQLite remains the engine; the schema is what changes.
- **Bridge** — a module whose output leaves the process. The WhatsApp CDP module is the canonical bridge.

---

## Non-goals (explicit)

- Replacing Playwright or Puppeteer.
- Replacing SQLite. It stays; it restructures.
- Replacing the WhatsApp Web interaction with any other channel (Telegram, Discord, REST polling). WhatsApp is the channel.
- Splitting the monolith into microservices. This is still one process per the layering rule.
- Adding AI/LLM to runtime decisions. Zero AI at runtime is a hard rule from the existing project.

---

## Conventions every doc must follow

- English. UI copy, identifiers, comments, log strings all English by default.
- Code references use absolute repo paths: `src/skills/scrape.js`.
- All new code lives under `src/api/` and follows the directory layout in `02-layered-architecture.md`.
- No file under `src/skills/`, `src/agents/`, `src/orchestrators/`, or `src/config/` is renamed, moved, or edited except where `04-sqlite-restructuring.md` explicitly authorizes an additive migration to `storage.js`.
- Schema changes are additive only. No `DROP COLUMN`, no `RENAME TABLE`. Forward-compatible.
- Every new module declares its inputs, outputs, side-effects, and idempotency in its `module.manifest.js`.

---

## Reading order for Opus 5

1. `01` to internalize the frozen surface.
2. `02` to draw the layer diagram.
3. `03` to design the events and channels.
4. `04` to design the schema and the snapshot-query API.
5. `05` to specify each module.
6. `06` to specify the HTTP/WS surface and the migration/rollback plan.

Opus 5 is expected to produce, at the end: a dependency graph, a channel-event table, a schema diff, and an API route table. Every claim must trace back to a section in this tree.