# Vibehangar on Cloudflare

Vibehangar runs in two places from the same code. Use Docker when you want everything on your own machine, or Cloudflare when you want it online without looking after a server. A backup moves a vault from one to the other.

```mermaid
flowchart LR
  person["Browser and AI tools<br/>encrypt and decrypt here"]
  subgraph docker["Docker, on your machine"]
    node["server/node.ts"] --> logic1["server/vault.ts"] --> file[("SQLite file")]
  end
  subgraph cf["Cloudflare"]
    files["Web app files<br/>free"]
    worker["cloudflare/src/worker.ts"] --> logic2["server/vault.ts"] --> object[("One database<br/>per vault")]
    worker --> registry[("Names and<br/>invitations")]
  end
  person --> node
  person --> files
  person --> worker
```

On Cloudflare it always holds many vaults, each with its own address, password and database, as described in [Hosting](HOSTING.md). If it is only for you, invite only yourself.

## Try it on your computer

This uses Cloudflare's own runtime, without an account. Nothing goes online.

```sh
npm install
cd cloudflare
npm install
npm run dev
```

Open http://localhost:8787. Anyone who can open that address can create a vault, because this only runs on your computer.

## Put it online

You need a free Cloudflare account.

```sh
npx wrangler login     # opens your browser
npm run deploy         # shows the address when it is done
npm run admin-key      # makes the key for invitations, once
npm run invite -- https://vibehangar.your-name.workers.dev
```

The last command prints an invitation link. Open it to create the first vault. Add two numbers for more: `npm run invite -- https://… 5 30` makes a link for five vaults that works for 30 days.

To use your own domain, add it to your Cloudflare account. Then open the Worker in the dashboard and add a custom domain such as `app.example.com` under **Settings**, **Domains & Routes**.

`npm run deploy` again updates it. Vaults stay as they are.

## Publish on every git push

Cloudflare can watch a GitHub repository and publish the web app and the server together after each push. Do the steps above once first, so the Worker and its admin key exist. Then open the Worker in the dashboard, connect your repository under **Settings**, **Builds**, and fill in:

| Field | Value |
|---|---|
| Production branch | `main` |
| Root directory | `cloudflare` |
| Build command | `npm ci && npm ci --prefix .. && npm run build` |
| Deploy command | `npx wrangler deploy` |

The Worker in the dashboard must have the same name as in `wrangler.jsonc`, which is `vibehangar`. The free plan has [3,000 build minutes a month](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/).

Cloudflare publishes as soon as its own build works. It does not wait for the tests on GitHub, so for a service with customers, choose a separate branch such as `live` as the production branch and merge into it when the tests have passed.

## Settings

In `cloudflare/wrangler.jsonc`:

| Variable | Default | |
|---|---|---|
| `SIGNUPS` | `invite` | `invite` needs an invitation, `open` lets anyone create a vault, `closed` takes no new ones |
| `MAX_VAULT_MB` | `50` | Size limit for each vault, files included |

The admin key is in `cloudflare/.admin-key`, which git ignores. It can make invitations and nothing else. To replace it, delete the file and run `npm run admin-key` again.

## What fits in the free plan

Check [Cloudflare's current limits](https://developers.cloudflare.com/durable-objects/platform/pricing/). These were read in January 2027.

| Limit | What it means here |
|---|---|
| 100,000 requests a day | An open page asks for changes 900 times an hour, or 180 when nobody touches it. That is about 110 hours of active use a day, by everyone together. |
| 5 GB in total | A vault with 3,000 items takes about 1 MB. Files take their own size. |
| 10 ms of processor time per request | Everyday requests took 2 to 8 ms on a laptop. Files above about 5 MB took longer and may be refused. |

When a daily limit is reached, requests fail until the next day. The paid plan starts at $5 a month. It has no daily limits, and bills what goes above its monthly allowance.

`node cloudflare/test/measure.ts` measures this again on your computer, after `npm test` in `cloudflare/`.

## Good to know

- Cloudflare encrypts the connection, so there is no certificate to set up.
- Cloudflare can restore an object's database to an earlier moment for 30 days. A vault or key you delete can exist there, encrypted, for that long.
- Cloudflare handles every request, so it sees what the operator of any server sees. [Security](SECURITY.md) has the list.
- There is no email, billing or admin page.
