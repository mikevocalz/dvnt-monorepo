# Contributing to DVNT

Run every command on this page from the repository root.

## Branches and pull requests

- Branch from `master`. It is the default branch. The release gate also runs on pushes to `main`.
- Name the branch `<type>/<short-description>`, for example `fix/native-post-request-timeout` or `test/promoter-exact-row-claim`. An area prefix such as `lynk/` is also in use for long-running room work.
- Write commit subjects as `type(scope): what changed`, for example `fix(auth): build email links only on first-party origins`. The types in use are `feat`, `fix`, `chore`, `ci`, `build` and `test`. Say what the change does for a member or a caller, not which files moved.
- Keep one concern per pull request. A fix ships with the regression test that fails without it.
- Each workflow in `.github/workflows` runs only when a pull request touches the paths in its `paths` filter. When you add a test file that a workflow should run, add its path to that workflow.

## Checks a change must pass

`pnpm check` runs the first three in order.

| Check | Command | What it covers |
| --- | --- | --- |
| Lint | `pnpm lint` | ESLint in every workspace. Lint fails on errors. Rules a workspace still violates are warnings, listed in that workspace's `eslint.config.mjs`. |
| Typecheck | `pnpm typecheck` | `tsc` in every workspace, through Turborepo. |
| Tests | `pnpm test` | Every `*.test.ts` under `packages/app` and `packages/ui`, then the `@dvnt/observability` suite. |
| Release gate | `pnpm verify:release` | Every scenario in `scripts/fixtures/release-regression/manifest.json` has a test that exists, asserts and runs in CI. |
| Edge Functions | `pnpm verify:functions` | Every function has a `verify_jwt` entry in `apps/mobile/supabase/config.toml`. |
| Web routes | `pnpm verify:routes` | Every navigation target in the web build resolves to a real Next route or a redirect. |
| Ticket issuance | `pnpm verify:issuance` | Static checks for the faults that have stopped paid ticket issuance, such as a new table with no `service_role` grant. |
| Live identifiers | `pnpm verify:identifiers` | No production account id is committed. |
| Port parity | `pnpm verify:parity` | See [Port parity](#port-parity). |

Run one workspace at a time while you work:

```bash
pnpm --filter @dvnt/app lint
pnpm --filter @dvnt/app typecheck
node --test packages/app/lib/navigation/registry.test.ts
```

Feature suites have their own scripts, such as `pnpm test:tickets`, `pnpm test:community` and `pnpm test:lynk-session`. The `scripts` block in [package.json](package.json) lists all of them. `.github/workflows/release-regression-gate.yml` shows the set that gates a release.

Tests use `node:test` and sit next to the code they cover.

## Code rules

[docs/code-standards.md](docs/code-standards.md) defines feature layout, platform file naming, store rules and the import boundaries that lint enforces. [docs/engineering-contract.md](docs/engineering-contract.md) defines the payments and identity invariants. Read both before you write code.

## Patches

Four mechanisms patch installed packages. All of them run during `pnpm install`.

| Mechanism | Where | Applied by |
| --- | --- | --- |
| pnpm patches | `pnpm-patches/*.patch`, registered under `pnpm.patchedDependencies` in `package.json` | pnpm, at install |
| patch-package patches | `apps/mobile/patches/*.patch` | the root `postinstall` script |
| Shell patches | `apps/mobile/scripts/patch-*.sh` | the root `postinstall` script, one after another |
| Native re-patch | `pnpm --filter mobile postinstall:native` | you, when you need to re-apply the two groups above without a full install |

The root `postinstall` tolerates a failed patch so that a web-only install still completes. That makes a missing patch silent. After a clean install and before a native build, run:

```bash
node scripts/verify-patches.mjs
```

It exits 1 and names each patch that is not applied. EAS builds for the `preview`, `apk` and `production` profiles set `STRICT_PATCHES=1`, as does the `native-install` job of the release gate.

When you add a shell patch, add it to the `postinstall` list in `package.json`, to `postinstall:native` in `apps/mobile/package.json`, and to the expectations in `scripts/verify-patches.mjs`.

## Dependency holds

`docs/dependencies/ledger.csv` is a census of every declared dependency, the version the lockfile resolves and what the registry publishes. `docs/dependencies/held.json` records each dependency that is held back on purpose, with the reason.

```bash
node scripts/audit-dependencies.mjs
node scripts/audit-dependencies.mjs --check
```

The first command reads the registry and rewrites the ledger. The second fails when a hold in `held.json` is no longer needed. The release gate runs the second.

Before you upgrade a held dependency, read its entry. Remove the entry in the same change that lifts the hold.

## Port parity

The app's routes were ported from an earlier single-app codebase. `scripts/verify-port-parity.mjs` checks that every original screen still exists here with its data wiring intact, and that each web screen carries the wiring of its native source. It compares against the committed fixture `scripts/fixtures/port-parity/original-routes.json`, generated from [github.com/mikevocalz/deviant](https://github.com/mikevocalz/deviant).

```bash
pnpm verify:parity
```

To regenerate the fixture you need a checkout of the original app. Point `DEVIANT_APP_DIR` at its `app` directory:

```bash
DEVIANT_APP_DIR=../deviant/app node scripts/verify-port-parity.mjs --write-fixture
```

[docs/port-parity-manifest.md](docs/port-parity-manifest.md) lists the screens and the debt the verifier reports.

## Documentation

- Reference pages live in `docs/`. Add each new page to [docs/README.md](docs/README.md) under one group.
- File names are lower-case kebab-case with no dates.
- Decision records go in `docs/adr/` with the next number.
- Records of how a change was built (handoffs, dated QA logs, evidence captures) go in `internal/`, which `.gitattributes` excludes from archives.
