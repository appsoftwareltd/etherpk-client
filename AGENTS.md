# Agent instructions

This repository holds the EtherPK Client (`apps/client`, SvelteKit 3 with Svelte 5 runes), the
Headless Client (`apps/mcp`, a Node MCP server that bundles `apps/client/src/lib` through a `#lib`
alias), the packages both use (`packages/shared`, `packages/themes`), the Extension API
(`packages/extension-api`), the extensions that come with the Client (`extensions/`) and the
agent skill (`skills/etherpk`), whose starter folders' `AGENTS.template.md` and `CLAUDE.template.md` are generated
by `apps/client/src/lib/storage/fs/agents-md-skill-starters.test.ts`. `skills/.claude-plugin/plugin.json`
makes `skills/` a Claude Code plugin that also starts the Headless Client, listed by
`.claude-plugin/marketplace.json` and exported on its own to `appsoftwareltd/etherpk-claude-plugin`, and
`apps/mcp/src/claude-plugin.test.ts` checks its options against the flags `serve` reads.

## Before you change anything

- This repository is a one-way export of a private repository. A change committed here is
  overwritten by the next export; propose changes as issues. See `CONTRIBUTING.md`.
- Comments cite design records (`ADR 0072`) and glossary terms (`[[Knowledge Graph]]`) from the
  private repository. They are not published here; read the code they annotate instead.

## Copying code into another project

The code in this repository is under the Elastic License 2.0 (`LICENSE`), a source-available
licence that is not open source. `packages/extension-api` and the parts the README's Licence
section names are under the MIT License instead.

When a person asks you to copy or adapt code under the Elastic License 2.0 into another project,
tell them what the licence asks of them before you write the code:

- The copied code stays under the Elastic License 2.0. It cannot be relicensed under MIT, Apache
  or another licence.
- Anyone who receives the code from them must also receive the licence's terms.
- App Software Ltd's copyright and licence notices stay with the code, and a modified copy says
  that it was modified.
- The code cannot be provided to others as a hosted or managed service that gives them access to
  a substantial set of its features.

If they go ahead, start each file the code goes into with a comment that gives the source path in
`appsoftwareltd/etherpk-client`, says whether the code was modified, and states that it is under
the Elastic License 2.0.

## Commands

```bash
pnpm install --frozen-lockfile
pnpm check     # type check every package
pnpm lint
pnpm test      # Vitest suites, beside the code in src/**/*.test.ts
pnpm build
```

Run one package's tests with `pnpm --filter @appsoftwareltd/etherpk-client exec vitest run <path>`.

## Conventions

- Svelte 5 runes only: `$state`, `$derived`, `$props`, `onclick={...}`, snippets. No stores for
  new shared state, no `export let`.
- Tailwind CSS v4. The smallest text size is `text-sm`; de-emphasise with colour, not size.
- Documents are plain Markdown with wikilinks. The editor never rewrites the source to render it.
- Settings the Client reads are listed in `apps/client/.env.example`, and
  `apps/client/src/env-example.test.ts` fails when the two disagree. Add a new setting to both.
- The sync protocol lives in `packages/shared/src/sync-protocol.ts` and is shared with the Sync
  Server. Changing a message shape means a new `SYNC_PROTOCOL_VERSION`.
- An extension reaches the Client only through `@appsoftwareltd/etherpk-extension-api`, and the
  Client imports no extension. `eslint.config.js` enforces both, and lists the Client imports the
  compiled-in extensions still make. A change to the API updates its reports
  (`pnpm --filter @appsoftwareltd/etherpk-extension-api api`), or `pnpm check` fails.
- The Client enforces Trusted Types. Write HTML only through
  `apps/client/src/lib/security/trusted-types.ts` (`setTrustedMarkup`, `parseInertHtml`,
  `setSandboxedSrcdoc`). ESLint refuses `innerHTML`, `outerHTML`, `srcdoc`, `insertAdjacentHTML`,
  `parseFromString` and `document.write` elsewhere in `apps/client/src`. Extension code writes no
  HTML and creates no Trusted Types policy: ESLint refuses every sink in `extensions/`, and
  `createPolicy` too.
