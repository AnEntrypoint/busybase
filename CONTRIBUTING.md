# Contributing

You need [Bun](https://bun.sh); `package.json` pins the version CI uses.

```sh
bun install
bun run dev                  # server that restarts on source changes and logs requests
bun run test:all             # every suite, in parallel
bun run test:all rest cli    # only suites whose name matches
bun run check                # typecheck, build, tests: what CI runs
bun run compile              # standalone executable for this machine
```

The dashboard is served at <http://localhost:54321/>.

- `src/*.js` are built files, and they are committed because `package.json` points at them. Run `bun run check` (or `bun run build`) before committing a source change; CI fails when they are stale.
- Source files carry no comments. Rationale goes in `AGENTS.md`; the architecture is described in `CLAUDE.md`.
- A change to something exported needs the matching change in `src/*.d.ts`.
- A new test suite goes in `tests/`, with its own port, and is listed in `tests/run-all.ts`.
- Note user-visible changes under "Unreleased" in `CHANGELOG.md`.

## Releasing

```sh
npm version minor            # rebuilds, commits and tags
git push --follow-tags       # the tag publishes to npm
```

Every push to `main` also refreshes the standalone binaries in the `latest` release.
