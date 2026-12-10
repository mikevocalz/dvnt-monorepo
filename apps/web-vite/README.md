# apps/web-vite

The Payload CLI runner. This workspace serves nothing and is not deployed.

`apps/web` runs the Payload admin, but it is a CommonJS project and the Payload CLI is ESM-only. This workspace is `"type": "module"`, re-exports the config from `packages/cms` in `src/payload.config.ts`, and exists so the CLI has somewhere to run.

## Set up

From the repository root:

```bash
cp apps/web-vite/.env.example apps/web-vite/.env
```

Fill in `DATABASE_URI` and `PAYLOAD_SECRET` at least. The template explains each variable.

## Commands

From the repository root:

```bash
pnpm --filter web-vite migrate            # apply Payload migrations to the `payload` schema
pnpm --filter web-vite migrate:create     # create a migration after changing a collection
pnpm --filter web-vite generate:types     # regenerate the Payload types
pnpm --filter web-vite generate:importmap # regenerate the admin import map
```

See [packages/cms/README.md](../../packages/cms/README.md) for the collections and access rules.
