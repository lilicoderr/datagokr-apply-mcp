<div align="center">

# datagokr-apply-mcp

**An MCP server that lets Claude search, apply for, and call Korea's open-data APIs (data.go.kr) on its own.**

[![CI](https://github.com/lilicoderr/datagokr-apply-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/lilicoderr/datagokr-apply-mcp/actions/workflows/ci.yml)
[![Security](https://github.com/lilicoderr/datagokr-apply-mcp/actions/workflows/security.yml/badge.svg)](https://github.com/lilicoderr/datagokr-apply-mcp/actions/workflows/security.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen)
![MCP](https://img.shields.io/badge/MCP-stdio%20JSON--RPC%202.0-8A2BE2)

**English** · [한국어](README.ko.md)

[Quick start](#quick-start) · [Tools](#tools-22) · [Recipes](docs/recipes.md) · [Error catalog](docs/error-catalog.md) · [Auto-apply](#auto-apply-for-api-keys) · [Security](#security) · [FAQ](#faq) · [Contributing](CONTRIBUTING.md)

</div>

---

> "Find a bus-arrival API, apply for it, then call it for tomorrow's schedule."
>
> Key issuance, double URL-encoding, XML parsing, daily quotas — Claude gets past every spot where Korean open-data APIs usually trip people up.

## Why

data.go.kr (the Korean public data portal) makes you do a lot by hand before the first call, and the API itself has sharp edges.

| Pain point | What this server does |
|---|---|
| Search → detail → **apply → wait for approval → copy key**, all by clicking | **Submits the application for you** through browser automation (one or many, key saved automatically) |
| Service key **double-encoding** → `SERVICE_KEY_IS_NOT_REGISTERED (30)` | Detects the key form and **retries once with the other form** on code 30 |
| Errors come back as **HTTP 200**; responses are JSON or XML at random | Parses both and turns `resultCode` into **a plain explanation plus a fix** |
| Guessing parameters → `resultCode 10/11/12` | `describe_api` shows **URL, required params, response fields** first |
| Transient failures (5xx, timeouts) | **Exponential-backoff retries** |
| Results span many pages | `fetch_all` / `export_data` **walk every page** |
| Daily quota (usually 1,000 calls) | `quota_status` estimates today's usage; `cacheSeconds` avoids repeat calls |

There are **zero runtime dependencies**: it uses only Node's built-in modules and implements the MCP protocol itself. Only the optional auto-apply feature needs `playwright-core`.

## Demo

A sample conversation (tool output abbreviated):

```text
You     ▸ Find the public-holiday API and tell me how to call it

Claude  ▸ search_datasets { query: "특일 정보" }
        ▸ describe_api { idOrUrl: "15012690", operation: "공휴일", saveAs: "holidays" }
          URL: …/SpcdeInfoService/getRestDeInfo
          [required] solYear   [optional] solMonth
        ▸ apply_status → apply_api { idOrUrl: "15012690" }   # no key yet? applies automatically
        ▸ call_api { endpoint: "holidays", params: { solYear: 2025, solMonth: "05" }, itemsOnly: true }
          ok · resultCode 00 · key encoding: Decoding · 1 attempt
```

Excerpt of real `describe_api` output (portal page 15012690; trimmed, values are Korean as served by the portal):

```jsonc
{
  "title": "한국천문연구원_특일 정보",
  "traffic": "개발계정 : 10,000 / 운영계정 : 활용사례 등록시 신청하면 트래픽 증가 가능",
  "endpoint": "https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getAnniversaryInfo",
  "operations": ["기념일 정보 조회", "공휴일 정보 조회", "국경일 정보조회", "24절기 정보 조회", "잡절 정보 조회"],
  "request": ["[필수] pageNo(페이지 번호) 예:1 — 페이지번호", "[필수] solYear(연) 예:2019 — 연", "[선택] solMonth(월) 예:02 — 월"]
}
```

> Tool descriptions and result fields are in Korean on purpose: the portal, its error messages and its users are Korean, and the model reads them directly.

## Quick start

**You need:** Node.js 20+ and, only for auto-apply, a data.go.kr account.

```bash
git clone https://github.com/lilicoderr/datagokr-apply-mcp.git
cd datagokr-apply-mcp
node bin/server.js doctor          # environment check (no install needed)
node bin/server.js doctor --fix    # also repairs what it safely can
```

### Other ways to run it

The package is **not published to the npm registry yet**, so `npx datagokr-apply-mcp` will not resolve until it is. Today you can:

```bash
npm pack                                   # builds datagokr-apply-mcp-<version>.tgz (runtime deps: none)
npm install -g ./datagokr-apply-mcp-<version>.tgz
datagokr-apply-mcp --version               # then use "datagokr-apply-mcp" as the MCP command
# or, without installing globally: npx --package ./datagokr-apply-mcp-<version>.tgz datagokr-apply-mcp
```

The packed tarball contains only `bin/`, `src/`, `skills/`, `docs/` and the README/CHANGELOG/LICENSE (no tests, no keys). `playwright-core` stays optional (auto-apply only).

### Any client: `--print-config`

```bash
node bin/server.js --print-config            # snippets for Claude Desktop, Claude Code and Cursor
node bin/server.js --print-config cursor     # just one (paths are filled in; no secrets are printed)
```

### Claude Code

```bash
claude mcp add datagokr -- node /absolute/path/to/datagokr-apply-mcp/bin/server.js
```

Or a project-level `.mcp.json` ([example](.mcp.json.example)):

```json
{
  "mcpServers": {
    "datagokr": { "command": "node", "args": ["/absolute/path/to/datagokr-apply-mcp/bin/server.js"] }
  }
}
```

### Claude Desktop

Add the same entry under `mcpServers` in `claude_desktop_config.json`.

### Claude Code skill (optional)

Copy [`skills/datagokr/SKILL.md`](skills/datagokr/SKILL.md) to `~/.claude/skills/datagokr/`. Claude will then follow **search → read spec → apply → call** whenever you ask for a public-data API.

## Tools (22)

Without `playwright-core` the server lists 18: the five auto-apply tools are replaced by `apply_setup`, which explains how to enable them (`use_api` stays and reports `needs_setup`).

**Explore and call** — no login needed

| Tool | What it does |
|---|---|
| `search_datasets` | Keyword search for open APIs (title, category, provider, summary, application count) |
| `find_apply_targets` | Keeps only **auto-approved REST** APIs and returns their ids (public pages, no browser) |
| `describe_api` | Data id → **request URL, required/optional params, response fields, traffic limit**. Pass `operation` (id or name part) to read another function of a multi-operation API |
| `call_api` | Calls an API (GET): auto key, double-encoding fix, JSON/XML parsing, retries, `itemsOnly`, `cacheSeconds` (TTL cache to save quota). After `describe_api` it **refuses to spend quota when a required param is missing** (`skipValidation:true` overrides) and warns on unknown param names |
| `fetch_all` | Walks every page and returns the merged items (`maxPages` default 5, max 50; `truncated` marks partial results). Same required-param check as `call_api` |
| `export_data` | Saves the full result as **CSV (Excel-safe BOM) or JSON** and returns only the path — keeps big datasets out of the model's context |
| `quota_status` | Today's (KST) per-key call count and estimated remaining quota |
| `explain_error` | `resultCode` → plain explanation (no code → the full table) |

**One click** — the whole core flow in one call

| Tool | What it does |
|---|---|
| `use_api` | `idOrUrl` → reads the spec → (if no stored key works) applies → saves the key (never overwrites) → test call with the spec's sample params → saves an endpoint alias → returns a ready-to-run example (`call_api` args, `curl`, a JS snippet; the key is only the `DATAGO_SERVICE_KEY` placeholder). **Submitting an application changes your portal account, so it only happens with `confirm:true`**; `dryRun:true` shows the plan without doing anything. Re-running continues where it stopped; progress and cancellation are supported. CLI: `datagokr-apply-mcp use <id\|url>` |

**Keys and aliases**

| Tool | What it does |
|---|---|
| `save_key` · `list_keys` · `remove_key` · `set_default_key` | Manage service keys (Encoding or Decoding form both work) |
| `save_endpoint` · `list_endpoints` · `remove_endpoint` | Store frequent URLs as aliases with default params |

**Auto-apply** — needs `playwright-core` and a login session

| Tool | What it does |
|---|---|
| `apply_login` | Opens a login window (non-blocking, password never stored) |
| `apply_status` | Checks that the login session is still valid |
| `apply_api` | Submits one application (`idOrUrl`) or many (`ids`, one shared browser, de-duplicated), then **reads the general auth key from My page and saves it** (masked in all output) |
| `apply_get_key` | Re-reads the general auth key (Encoding/Decoding) from My page › Development account and saves it like `save_key` |
| `my_applications` | Application status (pending/approved/rejected, counted) |

**Diagnostics**

| Tool | What it does |
|---|---|
| `doctor` | Checks Node, keys, network, browser, session and usage, and says how to fix each (CLI: `doctor`, `doctor --fix`) |

The server also exposes MCP resources (`datago://keys` masked, `datago://endpoints`, `datago://usage`, `datago://guide/usage`) and the `find-and-call-api` prompt.

## Auto-apply for API keys

```bash
npm install playwright-core                 # only if you want auto-apply
npx playwright-core install chromium        # bundled Chromium; your own browser is untouched
node bin/server.js doctor --fix             # should be all green
```

The flow Claude follows (each tool's description says what to do next):

0. `search_datasets` / `find_apply_targets` — pick an API; `describe_api` — read its spec (needs no login).
1. `apply_status` — am I logged in?
2. If not, `apply_login` — **opens a window and returns immediately**. You only **log in by hand**. The session is saved every few seconds and the window closes once `apply_status` confirms it (usually a one-time step).
3. `find_apply_targets` → `apply_api` — submit one or many applications. On success the **general auth key is read from My page and saved automatically** (never printed in full). If that step fails, run `apply_get_key`.
4. `call_api` — the saved key is attached for you. Right after approval it can take 1-2 h to activate (`resultCode` 20/30); `my_applications` shows the approval state.

`apply_*` results carry a Korean `message`, an English `hint` and, when there is a follow-up step, a `next` field. A tool that throws returns `error` + `hint`.

> **Checked on the live portal (2026-12):** login check, the paged application list, reading and saving the key from an application's detail page, submitting eight applications with `apply_api` (all approved), and API calls with that key. The one-step `use_api` flow was not checked. Key retrieval depends on the portal's markup, so it can break when the pages change. A value is saved only if it passes validation (Encoding decodes to Decoding, 40–200 chars, sane charset); otherwise nothing is saved. A different key already saved under the same name is never overwritten (the new one goes to `<name>-2`). **Fallback:** copy the general auth key from My page > Development account on data.go.kr and run `save_key`.

> Auto-apply works for **individual accounts and REST-type, auto-approved APIs**. LINK-type (external) and corporate-only APIs report "could not open the application form". Verified by applying for and getting 11 individual auto-approval APIs approved.

You can also get a key by hand: log in → **활용신청** on the API page → My page › Development account › **General auth key** → `save_key`.

### One click: `use_api`

```text
use_api { idOrUrl: "15012690", dryRun: true }       # what would happen (nothing changes)
use_api { idOrUrl: "15012690" }                      # no key? -> status needs_confirm + the plan to show you
use_api { idOrUrl: "15012690", confirm: true }       # submits the application, saves the key, test-calls, saves the alias
use_api { idOrUrl: "15012690" }                      # run again later: resumes, never re-applies
```

`status` tells the next step: `ready` · `needs_confirm` · `needs_login` (run `apply_login`) · `pending_activation` (the portal still rejects the key with code 20/30 — approval can take 1-2 h; `retryAfter` says when to re-run) · `need_params` · `needs_key` · `call_failed` · `apply_failed` · `unsupported` · `blocked_host` · `needs_setup`. Existing keys and aliases are never overwritten (`datago-2`, `api-<id>-2`). The flow record in the config file holds only the data id, timestamps and a key *name*. From a terminal: `node bin/server.js use 15012690 --dry-run`, then `--confirm` (`--param k=v`, `--json`; exit code 0 = ready, 2 = needs you, 1 = error).

> **Not verified against the live portal.** `use_api` is tested end to end against a local fake portal (headless Chromium in CI) and with mocks. The portal's real application form, key page and approval timing are unverified, so the first real run may need `showBrowser:true` or a manual `save_key`.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `DATAGO_CONFIG` | `~/.datago-mcp.json` | Stored keys and endpoints ([example](config.example.json)) |
| `DATAGO_USAGE` | `~/.datago-usage.json` | Call counts (key names only, never key values) |
| `DATAGO_EXPORT_DIR` | `~/datago-exports` | Where `export_data` writes (it never writes outside this folder) |
| `DATAGO_HOME` | `~/.datagokr-mcp` | Login-session (cookie) folder |
| `DATAGO_STATE` | `$DATAGO_HOME/storage-state.json` | Explicit session file path |
| `DATAGO_DEBUG` | off | `1` = debug logs to stderr (service key, cookies and stored keys masked as `***`) |
| `DATAGO_LOG_LEVEL` / `DATAGO_LOG_FORMAT` | off / `json` | `error\|warn\|info\|debug`; `text` for plain lines |
| `DATAGO_ALLOWED_HOSTS` | `data.go.kr`, `*.go.kr`, `*.or.kr` | Comma-separated domains (and subdomains) the service key may be sent to; replaces the default list |
| `DATAGO_ALLOW_LOCAL` | off | `1` disables the host allowlist and private-address checks (tests/development only) |

## Security

- **Passwords are never received, stored or logged.** You log in yourself in the browser.
- Only the session cookie is kept, in your **home folder** (`~/.datagokr-mcp/`, outside the repo) and listed in `.gitignore`, so it cannot be committed.
- The key file is written **atomically** (an interrupted write cannot corrupt it) with `0600` permissions on POSIX. A corrupt file is **backed up first**, so keys never vanish silently.
- `call_api` / `fetch_all` / `export_data` send the service key **only to allowed hosts** (`data.go.kr`, `*.go.kr`, `*.or.kr`, or your `DATAGO_ALLOWED_HOSTS`) and never follow redirects. Loopback, private, link-local and reserved addresses (including IPv4 wrapped in IPv6) are refused, and the check runs on **the same DNS answer the connection uses**, so DNS rebinding cannot swap the address in between.
- If a server echoes the request, the key is replaced with `***` before it reaches tool output or export files. `list_endpoints` masks a `serviceKey` pasted into a saved URL or its params.
- **Limits:** `*.or.kr` is not restricted to government bodies. To be strict, set `DATAGO_ALLOWED_HOSTS=data.go.kr` (add each agency host you need). Many agency APIs are plain `http://`, where the key travels unencrypted; use `https://` when the API supports it. Masking cannot catch a key that a server returns transformed (for example split or base64-wrapped).
- The auth key read by auto-apply is saved only to your key file; every tool output and log shows it masked.
- `list_keys` and `doctor` mask keys; the usage file holds no key values.
- `export_data` writes only inside the export folder, and CSV cells that start with `=`, `+`, `-` or `@` are neutralised against spreadsheet formula injection.
- CI scans the full git history for committed credentials and runs `npm audit` weekly.
- Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## FAQ

<details>
<summary><b>I keep getting resultCode 30 (SERVICE_KEY_IS_NOT_REGISTERED)</b></summary>

1. Right after applying, approval can take 1–2 hours. 2. Make sure the key belongs to this API. 3. The server already retries with the other Encoding/Decoding form, so a persistent 30 means a key problem. Run `node bin/server.js doctor`.
</details>

<details>
<summary><b>The apply_* tools are missing</b></summary>

Without `playwright-core` only those tools are disabled and `apply_setup` explains why. Run `npm install playwright-core && npx playwright-core install chromium` (or `doctor --fix`), then restart the server.
</details>

<details>
<summary><b>I hit the daily quota (22)</b></summary>

Development accounts usually get 1,000 calls/day (it varies by API), reset at midnight KST. `quota_status` shows today's calls through this server, and `cacheSeconds` on `call_api` avoids repeat calls. Registering a use case lets you request a higher production quota.
</details>

<details>
<summary><b>What if the portal changes its HTML?</b></summary>

Search, spec and apply rely on portal HTML. The parsers are pure functions ([`src/portal.js`](src/portal.js)) tested against real captured fixtures, so a break means refreshing the fixture and fixing one function. Please open an issue.
</details>

## Layout

```
datagokr-apply-mcp/
├─ bin/server.js        stdio MCP entry · doctor · --print-config · --version
├─ src/
│  ├─ mcp.js            MCP server (JSON-RPC 2.0 over stdio, no deps)
│  ├─ tools.js          call / explore / key tools
│  ├─ datago.js         calls · key encoding · resultCode mapping · backoff
│  ├─ security.js       host allowlist · address checks · key scrubbing
│  ├─ safefetch.js      HTTP client that checks the address it connects to
│  ├─ portal.js         portal detail/search page parsers
│  ├─ items.js, xml.js  response → items/paging normalisation · tiny XML parser
│  ├─ registry.js       key/endpoint store (atomic writes, corrupt-file backup)
│  ├─ usage.js, cache.js, breaker.js   daily call counts (KST) · TTL cache · circuit breaker
│  ├─ export.js         CSV/JSON export (path escape and formula injection guards)
│  ├─ apply.js, tools-apply.js, keyextract.js   auto-apply (Playwright)
│  ├─ doctor.js, selfcheck.js, printconfig.js   environment checks · install verification · client snippets
│  └─ ...               logging, resources/prompts, output schemas, hints
├─ skills/datagokr/     Claude Code skill
└─ test/                node:test (+ real-page fixtures)
```

## Development

```bash
npm ci                                # dev tools (typescript) + optional playwright-core
npm test                              # runs offline (fetch is injected, local test servers)
npm run typecheck
node --test --experimental-test-coverage
node bin/server.js doctor
```

The apply-flow browser tests (`test/apply-e2e.test.js`) drive headless Chromium against a **local fake portal**; they are skipped when Chromium is not installed. CI runs them in a dedicated Ubuntu `browser` job, where skipping is a failure. Passing there says nothing about the real data.go.kr, which remains **unverified** by these tests.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
