# Contributing to [release](https://github.com/dytsou/release)

We love your input! We want to make contributing to this project as easy and transparent as possible, whether it's:

- Reporting [an issue](https://github.com/dytsou/release/issues/new).
- Discussing the current state of the code.
- Submitting [a fix](https://github.com/dytsou/release/compare).
- Proposing [new features](https://github.com/dytsou/release/issues/new).
- Becoming a maintainer.

Please also read our [Code of Conduct](CODE_OF_CONDUCT.md).

## All Changes Happen Through Pull Requests

Pull requests are the best way to propose changes. We actively welcome your pull requests:

1. Fork the repo and create your branch from `main`.
2. If you've added code that should be tested, extend the matching test under `test/`, in the folder that matches the module under `lib/`.
3. If you've changed Action inputs, outputs, or caller requirements, update `README.md` / `README-zh.md`.
4. Run the local checks (see [Local development](#local-development)).
5. Open that pull request!

## Under the hood

This repository is a set of **composite GitHub Actions**:

| Path | Role |
| ---- | ---- |
| `github/` | GitHub Release + optional major tag + optional `from-package-json` |
| `package-json/` | Preset for `from-package-json=true` |
| `npm-publish/` | Publish to **npmjs** (skip if version exists) |
| `github-packages/` | Publish to **GitHub Packages** (skip if version exists) |
| `./` (root) | Combined entry (release + optional registry publishes) |
| `lib/release/` | Release gating, tag sync, and release-note helpers |
| `lib/bump/` | Version bump helpers for `bump-patch-version` |
| `lib/registry/` | Publish helpers for `npm-publish` and `github-packages` |
| `lib/shared/` | Code used by more than one folder: input checks, CLI entry, git runner, manifest reader, shell helpers |
| `test/release/` | Tests for `lib/release/` |
| `test/bump/` | Tests for `lib/bump/`, plus `fixtures/` |
| `test/registry/` | Tests for `lib/registry/` |
| `test/shared/` | Tests for `lib/shared/` |
| `test/` | Checks across all actions (action paths) |

Primary entries:

- `dytsou/release/github@v1`
- `dytsou/release/package-json@v1`
- `dytsou/release/npm-publish@v1`
- `dytsou/release/github-packages@v1`
- `dytsou/release@v1` (prefer pinning a commit SHA in production)

## Local development

```bash
node test/release/resolve-tag.test.mjs
node test/release/sync-from-package-json.test.mjs
node test/registry/read-package-meta.test.mjs
```

`test/bump/uv-compat.test.mjs` needs `uv` on PATH. Without it the test is skipped; set `REQUIRE_UV=1` to fail instead (CI does).

> [!NOTE]
> End-to-end GitHub Release / registry publish need a real repository and tokens; those paths are exercised in consumer CI.

## Any contributions you make will be under the MIT Software License

In short, when you submit changes, your submissions are understood to be under the same [MIT License](https://choosealicense.com/licenses/mit/) that covers the project. Feel free to contact the maintainers if that's a concern.

## Report issues/bugs using GitHub's [issues](https://github.com/dytsou/release/issues)

We use GitHub issues to track public bugs. Report a bug by [opening a new issue](https://github.com/dytsou/release/issues/new); it's that easy!
