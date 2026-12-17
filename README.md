# Release

Create a **GitHub Release**, **publish packages**, and/or **bump the patch version** from `package.json` / `pyproject.toml` / a semver tag.

Registry publish is split into two Actions:

- `dytsou/release/npm-publish` → **npmjs**
- `dytsou/release/github-packages` → **GitHub Packages**

Version bump (opens a PR):

- `dytsou/release/bump-patch-version` → bump `package.json` / `pyproject.toml` patch + PR

Release gating:

- `dytsou/release/version-check` → `release` output: `true` for manual runs or when `package.json`'s version differs from the push's base commit (needs `fetch-depth: 0`). Set `release-when: unreleased-version` to release a `workflow_run` of a CI run on a push instead, when that run succeeded and `v<version>` has no tag on origin. Check out `github.event.workflow_run.head_sha` first in that mode.

[![GitHub release](https://img.shields.io/github/v/release/dytsou/release)](https://github.com/dytsou/release/releases)
[![CI](https://github.com/dytsou/release/actions/workflows/ci.yml/badge.svg)](https://github.com/dytsou/release/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English](README.md) · [繁體中文](README-zh.md)

## Table of contents

- [Quick Start](#quick-start)
- [Actions](#actions)
- [Behavior](#behavior)
- [Inputs](#inputs)
- [Caller contract](#caller-contract)
- [Support](#support)
- [Contributing](#contributing)
- [Important Notes](#important-notes)

## Quick Start

1. **Checkout with history** — these Actions do not checkout. Use `fetch-depth: 0`.
2. **Add a caller workflow**:

### Publish to npmjs only

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0

- uses: dytsou/release/npm-publish@v1
  with:
    npm-token: ${{ secrets.NPM_TOKEN }}
```

### Publish to GitHub Packages only

```yaml
- uses: dytsou/release/github-packages@v1
  with:
    token: ${{ secrets.GITHUB_TOKEN }}
```

Job needs `permissions: packages: write` (and usually `id-token: write` if you enable provenance later).

### Publish to both registries (separate steps)

```yaml
# .github/workflows/publish.yml
name: Publish

on:
  push:
    branches: [main]
    paths: ["package.json"]
  release:
    types: [created]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  publish:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      packages: write
      id-token: write
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0

      - uses: dytsou/release/npm-publish@v1
        with:
          npm-token: ${{ secrets.NPM_TOKEN }}

      - uses: dytsou/release/github-packages@v1
        with:
          token: ${{ secrets.GITHUB_TOKEN }}
          # deps already installed by npm-publish in the same job:
          install-deps: "false"
          verify-pack: "false"
```

### GitHub Release (tag already exists)

```yaml
- uses: dytsou/release/github@v1
  with:
    tag: ${{ inputs.tag }}
```

### GitHub Release from package.json (optional)

```yaml
- uses: dytsou/release/github@v1
  with:
    from-package-json: "true"
    create-missing-tag: "true" # optional, default true
    commit-notes: "true" # optional, default true
    move-major-tag: "false"
```

### Bump patch version (opens a PR)

```yaml
# .github/workflows/bump-patch-version.yml
name: Bump patch version

on:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  bumpPatchVersion:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          fetch-tags: true

      - uses: dytsou/release/bump-patch-version@v1
```

To bump several `package.json` files in the same PR, list them in `package-json-path`, separated by newlines or commas:

```yaml
      - uses: dytsou/release/bump-patch-version@v1
        with:
          package-json-path: |
            package.json
            starter/package.json
```

By default only `npm` is bumped. To bump a Python project, set `ecosystems` to `python`; `pyproject-path` defaults to `pyproject.toml`. Add `uv-version` to verify the bumped `uv.lock`. To bump both, list both ecosystems:

```yaml
      - uses: dytsou/release/bump-patch-version@v1
        with:
          ecosystems: npm,python
          uv-version: "0.13.5"
```

### Combined root action

```yaml
- uses: dytsou/release@v1
  with:
    github-release: "true"
    npm-publish: "true"
    github-packages-publish: "true"
    npm-token: ${{ secrets.NPM_TOKEN }}
    token: ${{ secrets.GITHUB_TOKEN }}
```

Pin `@v1` for floating updates, or pin `@v1.2.0` / a commit SHA in production.

## Actions


| Action | Purpose |
| ------ | ------- |
| `dytsou/release/bump-patch-version@v1` | Bump the patch version of one or more `package.json` / `pyproject.toml` files and open a PR |
| `dytsou/release/npm-publish@v1` | Publish to **npmjs** (skip if version exists) |
| `dytsou/release/github-packages@v1` | Publish to **GitHub Packages** (skip if version exists) |
| `dytsou/release/github@v1` | GitHub Release + optional major tag; optional `from-package-json` |
| `dytsou/release/package-json@v1` | Preset: `from-package-json=true` |
| `dytsou/release@v1` | Combined (toggles for release + each registry) |

## Behavior

### `bump-patch-version`

1. Fail if the base branch has no commits after the latest tag (when tags exist).
2. Bump the patch segment in every file of the enabled `ecosystems`: `package-json-path` for `npm` (no npm lifecycle scripts), `pyproject-path` for `python`. All files are validated before any is written. A `pyproject.toml` bumps `[project].version`, and when a `uv.lock` sits beside it, also the root entry of that lock (so `uv sync --locked` still passes). Other tables are left alone. Ecosystems that are not listed are not touched.
3. If a `uv.lock` was rewritten and `uv-version` is set, run `uv lock --check` in its directory with that uv version (the action installs it). A failure stops the run before the PR opens. Without `uv-version`, the check is skipped and the run warns.
4. Open a pull request with the change.

### `npm-publish` / `github-packages`

1. Read `name` / `version` from `package.json`.
2. If `skip-if-exists` (default `true`) and that version is already on the registry → skip.
3. Optionally `pnpm install --frozen-lockfile --ignore-scripts`.
4. Optionally `pnpm pack` as a dry check.
5. `pnpm publish --tag <dist-tag>` to that registry only (see `dist-tag`).

### `github` (default)

1. Resolve tag from input or `github.ref_name`.
2. Create the GitHub Release; optionally move major tag `vN`.

### Optional `from-package-json: true`

1. Read `version` from `package.json`.
2. On tag push, require `v{version}` to match.
3. Otherwise create/push the tag when `create-missing-tag` is true.
4. Optionally prepend commit-list notes (`commit-notes`).
5. Create the GitHub Release.

Body placeholders: `__TAG__`, `__MAJOR__`.

## Inputs

See each `action.yml`. Registry Actions share:

| Name | Default | Description |
| :--- | :--- | :--- |
| `skip-if-exists` | `true` | Skip when `name@version` already exists |
| `dist-tag` | `auto` | npm dist-tag. `auto`: stable → `latest`; prerelease identifier (`1.0.0-beta.1` → `beta`, `2.0.0-rc.1` → `rc`) → that tag; other prereleases → `next`. Any other value is used as given |
| `install-deps` | `true` | Run `pnpm install` |
| `verify-pack` | `true` | Run `pnpm pack` before publish |
| `package-json-path` | `package.json` | Manifest path |
| `working-directory` | `.` | Package root |
| `pnpm-version` | _(empty)_ | pnpm for `pnpm/action-setup`; empty uses `packageManager`, else `10` |

`npm-publish` also takes `npm-token` (optional), `npm-access`.  
`github-packages` takes `token` (default `github.token`).

**npm Trusted Publishing (no npm token):** leave `npm-token` empty and grant `id-token: write` to the job. The action then publishes through GitHub OIDC.

```yaml
permissions:
  contents: read
  id-token: write
steps:
  - uses: dytsou/release/npm-publish@v1
    with:
      dist-tag: auto
```

`bump-patch-version` inputs: `ecosystems` (default `npm`; `npm`, `python`, comma-separated; only listed ecosystems are bumped), `package-json-path` (default `package.json`; for `npm`), `pyproject-path` (default `pyproject.toml`; for `python`), `base-branch`, `labels`, `token`, `uv-version` (optional; for `python`, the uv that runs `uv lock --check` on a rewritten `uv.lock`; empty skips the check). Paths take one per line or comma-separated; a line that names an existing file is used as written, so a file name may contain commas. Outputs: `version` (the new version of the first file, used in the PR title) and `versions` (one `path: version` line per file).

## Caller contract

### Prerequisites

1. Checkout before calling (`fetch-depth: 0`; bump also needs `fetch-tags: true`)
2. GitHub Release / tag create: `contents: write`
3. Bump PR: `contents: write` + `pull-requests: write`
4. GitHub Packages: `packages: write` (+ `id-token: write` if needed)
5. npmjs: `NPM_TOKEN` secret

### Local smoke (this repository)

```bash
node --test lib/*.test.mjs
```

## Support

### When things go wrong


| What you see | Likely cause |
| ------------ | ------------ |
| Version skipped | Already on that registry (`skip-if-exists`) |
| `token is required` | Missing token for GitHub Packages |
| `npm-token is empty and no GitHub OIDC token` | Add `permissions: id-token: write` to the job, or set `npm-token` |
| Publish failed after install | Registry auth / package `name` scope mismatch |
| `Version mismatch!` | Tag does not match `package.json` (`from-package-json`) |
| `Invalid npm package name` / `Invalid semver` | `package.json` `name`/`version` failed allowlist |
| `body must not contain ${{ secrets` | Release body template interpolates secrets — remove them |

## Contributing

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md).

## Important Notes

> [!IMPORTANT]
> **These Actions do not checkout.** Callers must checkout first with full history.

> [!WARNING]
> Do not put `${{ github.token }}` or `${{ secrets.* }}` literally inside release **body** templates in caller workflows — Actions will interpolate them into published notes. The Action rejects those expression patterns in `body` and redacts common `ghp_` / `github_pat_` shapes from notes.

> [!NOTE]
> `name` / `version` / tag / scope are allowlisted before shell or registry use. Prefer normal npm names and semver.

## License

This project is open source and available under the [MIT License](LICENSE).
