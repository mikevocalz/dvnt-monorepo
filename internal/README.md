# internal

Records of how this repository was built: handoffs, dated QA logs, evidence captures, per-step design series, prompts, spent codemods and skipped migrations. Nothing here is read by code, tests or CI.

- Paths mirror where each file used to live: `internal/docs/…` was `docs/…`, `internal/root/…` was the repository root, and so on. `internal/root/agents` was `.agents`, renamed because `.gitignore` ignores `.agents/`.
- `MOVES.tsv` lists every move as `from<TAB>to`, including files that moved to `scripts/fixtures/` or were renamed inside `docs/`.
- `.gitattributes` marks this folder `export-ignore`, so `git archive` leaves it out.
- Links between these files were not updated after the move.

To remove the folder, delete it. Nothing else depends on it.
