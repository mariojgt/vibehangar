# Architecture

```mermaid
flowchart LR
  subgraph you["Your computer: everything is decrypted here"]
    browser["Web app<br/>React, in the browser"]
    cli["cli.mjs<br/>command line and MCP server"]
    agent["Any AI tool<br/>Claude, Codex, Cursor, Gemini…"]
    files[("Projects<br/>.env, key files")]
  end
  subgraph host["Your server: only ciphertext"]
    api["HTTP API<br/>Node in Docker, or Cloudflare"]
    db[("One SQLite database<br/>per vault")]
  end
  agent -->|"MCP, or plain commands"| cli
  cli <--> files
  providers["GitHub, GitLab, Vercel, Netlify,<br/>Cloudflare, Supabase, Neon, Render,<br/>Railway, Fly.io, DigitalOcean, AWS, Sentry,<br/>Google, Microsoft Clarity, Stripe,<br/>OpenAI, Anthropic, OpenRouter, ElevenLabs"]
  browser & cli -->|your token, read only| providers
  browser -->|ciphertext| api
  cli -->|ciphertext| api
  api --> db
```

## The idea

The server is a small store for encrypted records. It knows that a record exists, when it changed and which token changed it. It cannot tell an app from a domain. Every feature (the map, costs, warnings, search) is computed on the client from decrypted data.

| Folder | What is in it | Runs in |
|---|---|---|
| `shared/` | Encryption, data model, `.env` parser, provider list, connectors, cost report, diagrams | Browser, CLI and tests |
| `server/` | HTTP API and database | Server |
| `cloudflare/` | The thin layer that runs `server/` on Cloudflare | Cloudflare |
| `cli/` | Scanner, command line, MCP tools | Your computer |
| `web/` | The web app | Browser |

`shared/vault.ts` is the one client all three front ends use, so a rule added there holds everywhere.

The server is split the same way. `server/vault.ts` and `server/registry.ts` hold every rule and know neither Node nor Cloudflare. They talk to the `Db` interface in `server/db.ts` and to the plain requests in `server/http.ts`.

| | Docker or Node | Cloudflare |
|---|---|---|
| Requests and files of the web app | `server/node.ts` | `cloudflare/src/worker.ts` |
| Database | `server/file-db.ts`, a file | A Durable Object's own SQLite |
| One vault, or many | `server/app.ts`, `server/hosted.ts` | Always many |

The same tests run against both, so a change that only works on one of them fails on GitHub.

## Data

```mermaid
erDiagram
  APP ||--o{ ENVIRONMENT : "runs as"
  ENVIRONMENT ||--o{ VARIABLE : has
  APP ||--o{ FILE : keeps
  APP ||--o{ TASK : has
  APP }o--o{ SERVICE : uses
  APP }o--o{ DOMAIN : "is reached at"
  SERVICE ||--o{ VARIABLE : "issued"
  ENVIRONMENT }o--o| SERVICE : "runs on"
  DOMAIN }o--o| ENVIRONMENT : "points to"
```

Each record has two encrypted slots:

- `meta`: names, links, costs, notes, and the *names* of variables
- `secret`: the value of a variable

They use different keys. A connected account keeps its token in the secret slot. What was read from it is one more record, encrypted with the metadata key. It is replaced on every refresh, so the server keeps no older versions of it.

File contents use the secret key too. That is how a token can see that `STRIPE_SECRET_KEY` exists without being able to read it. Exact fields are in [`shared/model.ts`](../shared/model.ts).

One record holds the settings: the currency, the budgets, and which widgets are on the dashboard and where. It is encrypted like the others. Every program writes back the fields it does not know, so an older one on another computer does not lose what a newer one saved. Where the widgets go on a screen is calculated in [`shared/widgets.ts`](../shared/widgets.ts) from their order and their size.

## Connectors

[`shared/connectors.ts`](../shared/connectors.ts) turns each provider's answers into the same shape: projects, events, costs by month, domains and alerts. [`shared/live.ts`](../shared/live.ts) matches projects to apps and compares charges with saved prices. To add a provider, write one function there, add its address to `CONNECTOR_HOSTS`, and add its token guide in `web/src/connect.tsx`. It has to allow requests from a browser (CORS). Cloudflare, for example, does not.

[`shared/registry.ts`](../shared/registry.ts) asks the registry of a domain when it ends. It has a table of the registries that answer a browser. A new ending goes into that table, and the browser is then allowed to reach its registry.

## What an app needs

[`cli/needs.ts`](../cli/needs.ts) reads a project folder and lists variables the code uses, tools, databases, commands and phone apps. A variable counts as needed when a `.env.example` lists it, or when the code has no default for it and its name looks like a credential or belongs to a known provider. It records names and file paths, never values.

The scanner asks for files only through [`cli/disk.ts`](../cli/disk.ts) and [`cli/git.ts`](../cli/git.ts). When the web page is built, [`web/src/scan/`](../web/src/scan) takes their place, so the page has the same scanner for a folder that somebody chooses. A browser hands out files with a delay, and the scanner does not wait. So whatever is not loaded yet counts as missing, gets loaded, and the scan starts again until nothing is missing. A page cannot start Git: it reads the index and the `.gitignore` files itself, and leaves the history to the command line.

[`shared/needs.ts`](../shared/needs.ts) compares that list with the vault. The web app, the command line and the MCP tools all use this one function. [`cli/machine.ts`](../cli/machine.ts) checks the tools on a computer with a fixed list of version commands.

## Writing safely

- Changes are sent as a batch that applies completely or not at all.
- Every change names the version it is based on. If something else changed the record first, the write is refused, so you and an agent cannot silently overwrite each other.
- The last 20 versions of each record are kept, encrypted, and can be restored from its edit form. Versions that were in use for a day or longer stay for 90 days, and so does the last one the owner saved, so a program that overwrites a key again and again cannot push out the good value. Deleted items go to the trash under Activity.
- The web app asks for changes every 4 seconds, so what an agent does shows up by itself. On a shared server it asks every 20 seconds while nobody touches the page.

## API

JSON over HTTP under `/api`, with `Authorization: Bearer …`. You normally use it through the CLI or MCP, because whoever calls it has to do the encryption. To write your own client, import `Vault` from `shared/vault.ts`:

```ts
const vault = await Vault.fromToken('http://localhost:7420', process.env.VIBEHANGAR_TOKEN)
console.log(vault.data.apps.map((app) => app.name))
```

| Route | Who | |
|---|---|---|
| `GET /status`, `GET /health` | anyone | Version, whether a vault exists, password settings |
| `POST /setup`, `/restore/…` | setup code | Works once, while there is no vault. A backup comes back in pieces: `start`, `records`, `files/:id`, `finish`. |
| `POST /login` | password or recovery key | Starts a session |
| `GET /session` | signed in | Access level and wrapped keys |
| `GET /records?since=n&limit=500` | signed in | Records changed after position `n`, without secret slots. `more` means there is another page. |
| `POST /batch` | can edit | Create, change and delete |
| `POST /secrets/read` | secrets access | Secret slots by id. Logged. |
| `GET`, `PUT /files/:id` | secrets access | Encrypted file contents. Reads are logged. |
| `/backup`, `/backup/records`, `/backup/files/:id`, `/backup/last` | owner, or a token for backups | Encrypted, and put together by the browser or the program |
| `/tokens`, `/audit`, `/revisions`, `/password`, `/recovery`, `/rekey` | owner | |

A hosted server adds `POST /vaults` on its front page and `DELETE /vault` for owners. On Cloudflare there is also `POST /invites` for the operator. Each vault has the same API under `/v/<address>/api`. The address is a random code. `POST /salt` and `POST /login` on the front page sign in with a username: the list of vaults looks up whose vault it is and passes the question on to it, so the browser only learns the address when the vault has said yes.

## MCP tools

| Read | Write | Secrets |
|---|---|---|
| `overview` `get_app` `search` `get_diagram` `cost_report` `income_report` `live_status` `security_report` `check_app` `test_keys` `find_projects` | `save_app` `set_icon` `save_environment` `save_service` `save_domain` `save_task` `delete_item` `scan_project` `sync_accounts` | `import_env_file` `write_env_file` `set_variables` `generate_secret` `save_file` `write_file` `reveal_secret` |

The MCP server runs on your computer and talks to the AI tool over stdio. There is no remote MCP address on purpose: it would have to decrypt on the server.
