# AI Studio critique

## What works

- The dashboard is information dense and account centered.
- Missing schema is visually distinct from an empty installation.
- Review decisions stay close to the full draft.
- Source secrets are reduced to presence states.
- Production gates are separate from routine account configuration.
- Audit and activity are readable without exposing prompts or credentials.

## Weaknesses

- The current editorial migration does not include `editorial_system_settings`, so the global stop UI cannot operate against that schema until the migration is reconciled.
- The current migration also lacks an account-source join table. Dashboard source health is therefore network-wide, not truly account-specific.
- `/ai-studio` is not registered in the existing application chrome seam because that file is outside the editable scope. The studio currently renders inside the marketing chrome with its own internal navigation.
- Forms use progressive server actions without optimistic pending feedback. This is resilient but less polished than a hydrated control.
- Only a logged-out HTTP smoke check was run. Spacing, contrast and interaction still need a staff-session visual pass.

## Recommended next iteration

1. Reconcile the settings and grants schema in a migration owned by the database workstream.
2. Add account-source assignments and use them in account cards.
3. Register the studio in the web chrome decision list after cross-agent ownership allows it.
4. Add pending and optimistic review feedback with React `useActionState` once browser behavior is verified.
