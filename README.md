<div style="text-align: center;">
  <img src="assets/2obrain-logo.svg" width="280" alt="2oBrain logo">
</div>

# 2oBrain (English/[Español](https://github.com/oscampo/2oBrain/blob/41e339882223daf39d17abb1c5238bd678893afe/README_SP.md))

A records+memories "second brain": atomic, dated, sourced records in Postgres
(Supabase), grouped into memories (projects, people, topics), searchable by
any MCP client (Claude, or anything else that speaks MCP), with a local
dashboard for search/capture/maintenance and an interactive force-directed
graph of how your memories connect.

Not a note-taking app. Not a wiki. Every fact has a date and a source,
always, no fact is "recalled" from an LLM's memory, only ever retrieved
from what was actually written down.

## Access it from anywhere

The database is the single source of truth, not any one app or machine.
Once a hosted MCP server is deployed (Fase 8 of the install), the same
`search`/`remember` reach whatever client you're in, Claude Code, Claude
Chat, Claude Cowork, a generic MCP-speaking CLI, desktop or mobile, with
no separate sync step and no client-specific setup beyond connecting to
the one URL. This isn't aspirational: the same design was verified live
across all four of those surfaces (Code, Chat, Cowork, a generic CLI) and
from a phone, before this scaffold existed. No client gets a special path
or a degraded one; the MCP server is the same thin layer for all of them.

Even a CLI that only speaks stdio, not MCP over HTTP/SSE, natively (proven
with Ollama's own CLI) can reach it: Fase 8 generates a small launcher
script (`2oBrain.bat`/`2oBrain.sh`) that bridges stdio to the deployed
endpoint via `supergateway`, no code changes needed on either side.

## Architecture

- **`scripts/db/`**, the engine. CLI scripts, one job each: `remember.mjs`
  writes a fact, `search.mjs` finds records+pages (hybrid vector+full-text),
  `search-log.mjs` keeps an optional history of your searches (off by default)
  and measures whether they find the right answer,
  `timeline.mjs` lists a memory's history, `merge-memories.mjs`/`memory-link.mjs`
  manage the memory graph, `doctor.mjs` checks integrity, and a dozen more.
  Every script is a normal Node CLI, run it directly, no framework.
- **`scripts/db/server/`**, a local Hono server that exposes those same
  scripts over HTTP for a browser dashboard (`scripts/db/server/public/`):
  search with LLM-synthesized answers, a live d3-force graph of your memories,
  fact capture, memories maintenance.
- **`supabase/functions/mcp-server/`**, a hosted MCP server (Supabase Edge
  Function) that exposes `search`/`remember` to any MCP client over the network, Claude Desktop,
  Claude Code, Claude Chat/Cowork, or anything else that speaks MCP.
- **`scripts/hooks/`**, a Claude Code `Stop` hook (nudges you to capture a
  fact before closing a turn), a `UserPromptSubmit` hook (detects a
  day-start greeting and forces a review of `MEMORY.md`'s startup checklist,
  deterministically, not by hoping Claude remembers).
- **`skills/`**, `segundo-cerebro-capture` (when/how to save a fact from
  a session that has DB access) and `extract-code-records` (extract records
  from a session that has *no* access to this repo, another project,
  a remote container, as JSON you bring back and ingest later).

## Quick start

**Requires Claude Code** (terminal, the desktop app's Code tab, or a VS
Code/JetBrains extension), anywhere with real file system and shell
access. This will not work from Claude Chat (claude.ai web/mobile) or
Cowork: neither has the tools to clone a repo, write `.env`, or keep a
local server running, and pasting the message below into one of those
will just fail or stall with no real progress.

In Claude Code, tell it:

```
Follow the instructions defined here: https://github.com/oscampo/2oBrain
```

That single message is meant to be enough, even in a brand new session
with nothing cloned yet. Before anything else, the agent should:

1. Check whether `git` is installed (`git --version`); if not, install it
   for the detected OS itself, not ask you to go do it.
2. Clone this repo (`git clone https://github.com/oscampo/2oBrain.git`)
   into a sensible folder, `./2oBrain/` by default unless that collides
   with something already there.
3. Detach it from this repo (`git remote remove origin`), inside the new
   folder: a clone keeps pointing at `oscampo/2oBrain` by default, and
   your copy is meant to become fully yours, not a fork someone could
   confuse for a place to push back to.
4. Move into that folder and continue from `CLAUDE.md`, which is a guided
   installation script, not documentation to read passively.

From there, `CLAUDE.md` takes over end to end: creating the Supabase
project and applying `scripts/db/schema.sql`, filling in `.env` (see
`.env.example`), choosing which MCP server to deploy (or skipping that
and using the dashboard/CLI only), and getting to know you, facts about
you go into `records` under a `usuario` category in your own database, and
how you want the assistant to behave gets written straight into
`CLAUDE.md`'s own "How to work with the user" section.

Once installed, reopen your agent **from inside this cloned folder** in
future sessions, that's what makes your `CLAUDE.md`/`MEMORY.md` identity
persist turn to turn instead of starting over each time, and what you're
querying with `search`/`memory-status.mjs` from any other client.

## What doesn't ship here

Your own records, memories, and any narrative pages inside your local `2oBrain` folder are yours, this repo ships empty
(gitignored by default, see `.gitignore`). `MEMORY.md` ships as a blank
template the interview script fills in with you, not a worked example.

## License

MIT, see `LICENSE`.
