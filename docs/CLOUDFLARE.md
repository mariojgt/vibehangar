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

On Cloudflare it always holds many vaults, each with its own address, password and database, as described in [Hosting](HOSTING.md). If it is only for you, set `SIGNUPS` to `closed` after you made your account.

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
```

Open the address and choose **Create an account**. People sign up with a username and a master password. Anybody who knows the address can do that.

To choose who may sign up, set `SIGNUPS` to `invite` in `cloudflare/wrangler.jsonc`, run `npm run deploy`, and make invitations:

```sh
npm run admin-key      # makes the key for invitations, once
npm run invite -- https://vibehangar.your-name.workers.dev
```

The last command prints an invitation link. Add two numbers for more: `npm run invite -- https://… 5 30` makes a link for five accounts that works for 30 days.

To use your own domain, add it to your Cloudflare account. Then open the Worker in the dashboard and add a custom domain such as `example.com` under **Settings**, **Domains & Routes**.

`npm run deploy` again updates it. Vaults stay as they are.

## Accounts with an email address

Without this, people sign up with a username, and no email is sent. With it, they sign up with their email, and the code that proves the address is sent through [Resend](https://resend.com). Only the Cloudflare version has accounts. A server in Docker never asks for an email address.

1. Create a Resend account and add your domain under **Domains**. The button **Sign in to Cloudflare** adds the DNS records for you.
2. Set `MAIL_FROM` in `cloudflare/wrangler.jsonc` to an address on that domain, and run `npm run deploy`.
3. In Resend, create an API key with **Sending access** only. Store it in Cloudflare. The command asks for it, and it goes nowhere else:

   ```sh
   npx wrangler secret put RESEND_API_KEY
   ```
4. Change the terms and the privacy policy in `shared/legal.ts`. They say that you do not ask for an email address. Then you do, and Resend gets it to deliver the codes.

From then on the sign-in page asks for an email address. Accounts with a username keep working: people type it in the same field and then their password. To go back, run `npx wrangler secret delete RESEND_API_KEY`.

How it works:

- **The email only says where the vault is.** The master password still opens it, in the browser. Nobody can reset that password by email, and a stolen mailbox does not open a vault.
- A code has six digits, works once, for 10 minutes and for five tries. Only the page that asked for it can use it, so a stranger who tries codes or asks for new ones does not get in the way.
- A visitor gets at most five codes an hour and eight a day for an address, and 15 a day for all addresses together. An address gets at most 25 a day from everyone.
- Signing in gives the same answer whether or not an address has an account.
- A browser that was used before remembers the address and goes straight to the password.
- Deleting a vault deletes the address with it.
- `SIGNUPS` still decides who may sign up.

Resend's free plan sends [100 emails a day](https://resend.com/docs/knowledge-base/account-quotas-and-limits). Vibehangar stops at `MAILS_PER_DAY` (95). New accounts can use 40% of them and sign-ins the rest, and a part of those is kept for people who did not ask for a code yet that day. After that, a new device needs the saved address of the vault until the next day.

## The public pages

`site/` holds the front page, **How it works**, the sitemap and the pictures for shared links. They are at the top of the site, and the app is at `/login`. They describe vibehangar.com, so change the texts and addresses for your own service, or leave them out: `SITE=0 npm run deploy` puts the app at the top instead. `node scripts/site-images.ts` draws the pictures again.

## Publish on every git push

Cloudflare can watch a GitHub repository and publish the web app and the server together after each push. Do the steps above once first, so the Worker exists. Then open the Worker in the dashboard, connect your repository under **Settings**, **Builds**, and fill in:

| Field | Value |
|---|---|
| Production branch | `main` |
| Root directory | `cloudflare` |
| Build command | `npm ci --prefix .. --ignore-scripts && npm run build` |
| Deploy command | `npx wrangler deploy` |
| Builds for non-production branches | off |

Cloudflare installs what is in `cloudflare/` by itself, so the build command only adds the rest. The Worker in the dashboard must have the same name as in `wrangler.jsonc`, which is `vibehangar`. The free plan has [3,000 build minutes a month](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/).

The database needs nothing: each vault adds what a new version needs the next time somebody opens it, and keeps what it has.

Cloudflare publishes as soon as its own build works. It does not wait for the tests on GitHub, so for a service with customers, choose a separate branch such as `live` as the production branch and merge into it when the tests have passed.

## Settings

In `cloudflare/wrangler.jsonc`:

| Variable | Default | |
|---|---|---|
| `SIGNUPS` | `open` | `open` lets anyone create an account, `invite` needs an invitation, `closed` takes no new ones |
| `NEW_PER_DAY` | `100` | How many new accounts fit in 24 hours, from everybody together. One address can make five an hour |
| `MAX_VAULT_MB` | `20` | Size limit for each vault, files included |
| `MAIL_FROM` | `Vibehangar <no-reply@vibehangar.com>` | The sender of sign-in codes, once there is a `RESEND_API_KEY` |
| `MAILS_PER_DAY` | `95` | How many emails may be sent in 24 hours |

The admin key for invitations is in `cloudflare/.admin-key`, which git ignores. It can make invitations and nothing else. To replace it, delete the file and run `npm run admin-key` again.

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
- There is no billing or admin page.
