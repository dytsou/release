# Release

建立 **GitHub Release**、**publish 套件**，並／或 **bump patch 版本**（從 `package.json`／`pyproject.toml`／semver tag）。

Registry publish 拆成兩個 Action：

- `dytsou/release/npm-publish` → **npmjs**
- `dytsou/release/github-packages` → **GitHub Packages**

版本 bump（開 PR）：

- `dytsou/release/bump-patch-version` → bump `package.json`／`pyproject.toml` patch + PR

發布閘門：

- `dytsou/release/version-check` → `release` 輸出：手動執行，或 `package.json` 的版本與 push 的 base commit 不同時為 `true`（需要 `fetch-depth: 0`）。設定 `release-when: unreleased-version` 時，改為對 `workflow_run`（push 觸發的 CI 執行）判斷：該次 CI 成功、origin 上沒有 `v<version>` tag 時為 `true`。此模式下要先 checkout `github.event.workflow_run.head_sha`

[![GitHub release](https://img.shields.io/github/v/release/dytsou/release)](https://github.com/dytsou/release/releases)
[![CI](https://github.com/dytsou/release/actions/workflows/ci.yml/badge.svg)](https://github.com/dytsou/release/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English](README.md) · [繁體中文](README-zh.md)

## 目錄

- [快速開始](#快速開始)
- [Actions](#actions)
- [行為](#行為)
- [輸入](#輸入)
- [Caller 契約](#caller-契約)
- [支援](#支援)
- [貢獻](#貢獻)
- [重要說明](#重要說明)

## 快速開始

1. **先 checkout 完整歷史** — 這些 Action 不會 checkout。請使用 `fetch-depth: 0`。
2. **加入 caller workflow**：

### 只 publish 到 npmjs

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0

- uses: dytsou/release/npm-publish@v1
  with:
    npm-token: ${{ secrets.NPM_TOKEN }}
```

### 只 publish 到 GitHub Packages

```yaml
- uses: dytsou/release/github-packages@v1
  with:
    token: ${{ secrets.GITHUB_TOKEN }}
```

Job 需要 `permissions: packages: write`（若之後開 provenance，通常還要 `id-token: write`）。

### 兩個 registry 都 publish（分開兩個 step）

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
          # 同一個 job 裡 npm-publish 已裝過 deps：
          install-deps: "false"
          verify-pack: "false"
```

### GitHub Release（tag 已存在）

```yaml
- uses: dytsou/release/github@v1
  with:
    tag: ${{ inputs.tag }}
```

### 從 package.json 做 GitHub Release（optional）

```yaml
- uses: dytsou/release/github@v1
  with:
    from-package-json: "true"
    create-missing-tag: "true" # 可選，預設 true
    commit-notes: "true" # 可選，預設 true
    move-major-tag: "false"
```

### Bump patch 版本（開 PR）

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

若要在同一張 PR 內 bump 多個 `package.json`，請在 `package-json-path` 列出（換行或逗號分隔）：

```yaml
      - uses: dytsou/release/bump-patch-version@v1
        with:
          package-json-path: |
            package.json
            starter/package.json
```

預設只 bump `npm`。要 bump Python 專案，把 `ecosystems` 設為 `python`；`pyproject-path` 預設為 `pyproject.toml`。加上 `uv-version` 可檢查改寫後的 `uv.lock`。要同時 bump 兩者，兩個都列出：

```yaml
      - uses: dytsou/release/bump-patch-version@v1
        with:
          ecosystems: npm,python
          uv-version: "0.13.5"
```

### 合併 root action

```yaml
- uses: dytsou/release@v1
  with:
    github-release: "true"
    npm-publish: "true"
    github-packages-publish: "true"
    npm-token: ${{ secrets.NPM_TOKEN }}
    token: ${{ secrets.GITHUB_TOKEN }}
```

Major tag（`@v1`）會跟著同 major 浮動；固定版本請用 `@v1.2.0` 或 commit SHA。

## Actions


| Action | 用途 |
| ------ | ---- |
| `dytsou/release/bump-patch-version@v1` | Bump 一或多個 `package.json`／`pyproject.toml` 的 patch 並開 PR |
| `dytsou/release/npm-publish@v1` | Publish 到 **npmjs**（版本已存在則跳過） |
| `dytsou/release/github-packages@v1` | Publish 到 **GitHub Packages**（版本已存在則跳過） |
| `dytsou/release/github@v1` | GitHub Release + 可選 major tag；可選 `from-package-json` |
| `dytsou/release/package-json@v1` | 預設：`from-package-json=true` |
| `dytsou/release@v1` | 合併（release + 各 registry 開關） |

## 行為

### `bump-patch-version`

1. 若已有 tag，且 base branch 沒有比最新 tag 更新的 commit → 失敗。
2. 對啟用的 `ecosystems` 內每個檔案 bump patch：`npm` 用 `package-json-path`（不跑 npm lifecycle scripts），`python` 用 `pyproject-path`。所有檔案都先驗證，全部通過才寫入。`pyproject.toml` 會更新 `[project].version`；旁邊有 `uv.lock` 時一併更新其中的根專案項目（`uv sync --locked` 才會通過）。其他 table 不動。未列出的生態系不會被碰。
3. 若改寫了 `uv.lock` 且有設定 `uv-version`，用該版本的 uv 在該目錄執行 `uv lock --check`（由 action 安裝）。失敗就停止，不開 PR。未設定 `uv-version` 則跳過檢查並顯示警告。
4. 開一張 PR。

### `npm-publish` / `github-packages`

1. 讀取 `package.json` 的 `name` / `version`。
2. 若 `skip-if-exists`（預設 `true`）且該版本已在 registry → 跳過。
3. 可選執行 `pnpm install --frozen-lockfile --ignore-scripts`。
4. 可選執行 `pnpm pack` 當 dry check。
5. 對**該 registry** 執行 `pnpm publish --tag <dist-tag>`（見 `dist-tag`）。

### `github`（預設）

1. 從 input 或 `github.ref_name` 解析 tag。
2. 建立 GitHub Release；可選移動 major tag `vN`。

### 可選 `from-package-json: true`

1. 讀取 `package.json` 的 `version`。
2. tag push 時要求 `v{version}` 一致。
3. 否則在 `create-missing-tag` 為 true 時建立／push tag。
4. 可選加上 commit list notes（`commit-notes`）。
5. 建立 GitHub Release。

Body 佔位符：`__TAG__`、`__MAJOR__`。

## 輸入

詳見各 `action.yml`。Registry Actions 共用：

| 名稱 | 預設 | 說明 |
| :--- | :--- | :--- |
| `skip-if-exists` | `true` | `name@version` 已存在則跳過 |
| `dist-tag` | `auto` | npm dist-tag。`auto`：穩定版 → `latest`；預發布識別字（`1.0.0-beta.1` → `beta`、`2.0.0-rc.1` → `rc`）→ 該 tag；其他預發布 → `next`。其他值照原樣使用 |
| `install-deps` | `true` | 執行 `pnpm install` |
| `verify-pack` | `true` | publish 前執行 `pnpm pack` |
| `package-json-path` | `package.json` | manifest 路徑 |
| `working-directory` | `.` | 套件根目錄 |
| `pnpm-version` | _(空)_ | 給 `pnpm/action-setup` 的版本；空則用 `packageManager`，否則 `10` |

`npm-publish` 另需 `npm-token`（可選）、`npm-access`。  
`github-packages` 使用 `token`（預設 `github.token`）。

**npm Trusted Publishing（不需要 npm token）：** 留空 `npm-token`，並在該 job 加上 `id-token: write`。Action 會透過 GitHub OIDC 發布。

```yaml
permissions:
  contents: read
  id-token: write
steps:
  - uses: dytsou/release/npm-publish@v1
    with:
      dist-tag: auto
```

`bump-patch-version` 輸入：`ecosystems`（預設 `npm`；可填 `npm`、`python`，逗號分隔；只 bump 列出的生態系）、`package-json-path`（預設 `package.json`；用於 `npm`）、`pyproject-path`（預設 `pyproject.toml`；用於 `python`）、`base-branch`、`labels`、`token`、`uv-version`（選填；用於 `python`，用該版本的 uv 對改寫後的 `uv.lock` 執行 `uv lock --check`；留空則跳過檢查）。路徑可換行或逗號分隔；整行若是存在的檔名則照原樣使用，因此檔名可含逗號。輸出：`version`（第一個檔案的新版本，PR 標題使用）與 `versions`（每個檔案一行 `path: version`）。

## Caller 契約

### 前置條件

1. 呼叫前先 checkout（`fetch-depth: 0`；bump 另需 `fetch-tags: true`）
2. GitHub Release／建 tag：`contents: write`
3. Bump PR：`contents: write` + `pull-requests: write`
4. GitHub Packages：`packages: write`（需要時加 `id-token: write`）
5. npmjs：`NPM_TOKEN` secret

### 本倉庫本地檢查

```bash
node --test lib/*.test.mjs
```

## 支援

### 常見狀況


| 你看到的現象 | 可能原因 |
| ------------ | -------- |
| Version skipped | 該 registry 已有此版本（`skip-if-exists`） |
| `token is required` | GitHub Packages 缺少 token |
| `npm-token is empty and no GitHub OIDC token` | 在 job 加上 `permissions: id-token: write`，或設定 `npm-token` |
| Publish failed after install | registry 認證／package `name` scope 不符 |
| `Version mismatch!` | tag 與 `package.json` 不一致（`from-package-json`） |
| `Invalid npm package name` / `Invalid semver` | `package.json` 的 `name`/`version` 未通過 allowlist |
| `body must not contain ${{ secrets` | release body 範本插到了 secrets — 請移除 |

## 貢獻

歡迎貢獻 — 見 [CONTRIBUTING.md](CONTRIBUTING.md) 與 [Code of Conduct](CODE_OF_CONDUCT.md)。

## 重要說明

> [!IMPORTANT]
> **這些 Action 不會 checkout。** Caller 必須先以完整歷史 checkout。

> [!WARNING]
> 不要在 caller workflow 的 release **body** 範本裡寫 `${{ github.token }}` 或 `${{ secrets.* }}` — Actions 會把它們插值進公開的 release notes。Action 會拒絕這類 expression，並 redact 常見的 `ghp_` / `github_pat_` 形狀。

> [!NOTE]
> `name` / `version` / tag / scope 在進入 shell 或 registry 前會做 allowlist 檢查。

## License

本專案以 [MIT License](LICENSE) 開源。
