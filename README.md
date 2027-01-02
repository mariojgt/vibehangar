<h1><picture><source media="(prefers-color-scheme: dark)" srcset="web/public/logo-on-dark.svg"><img src="web/public/logo-on-light.svg" alt="Vibehangar" width="420"></picture></h1>

Every app you've built, parked in one place.

Keep track of every app you build: where the code is, where it runs, which services it uses, what is in its `.env`, whether the last release worked, when its domain expires and what it really costs. You edit it in a web app. Your AI tools read and update it over MCP.

Run it on your own machine, or use it online at [vibehangar.com](https://vibehangar.com). Either way, everything is encrypted before it reaches the server.

![A map of one app with its domain, environments, services and prices](docs/map.png)

## What it does

- **Tells you what each app needs.** It reads the code and lists the keys, accounts, signing files, tools and databases the app depends on, what is still missing, and where to get it. Works even for projects without a `.env` file.
- **Knows phone apps.** Package name, bundle ID, version, signing key and passwords for Google Play and the App Store. Reads native projects, Expo, Flutter, Capacitor and Bubblewrap.
- **Finds anything.** Press <kbd>⌘K</kbd> or <kbd>Ctrl K</kbd> and ask "where is my Stripe key": it names the app, the environment, the file on your computer and the login. <kbd>⌘↵</kbd> copies the key, or opens the folder of an app. Typing mistakes are fine. `vibehangar find` and your AI tools give the same answer.
- **Lists your AI tools.** `vibehangar computer --save` notes every MCP server, skill, agent and command on a computer, and the AI tools page shows where each one is, next to those in your projects.
- **Knows your AI setup.** Which MCP servers, instructions and skills each project has, and whether a key is written out in one of those files. It saves the key's name, never the key.
- **Knows where every project is.** The folder on each of your computers, the repository, the live address, the host and the last commit. `vibehangar where` lists them all, and the dashboard points out apps that still cost money although nobody has worked on them for months. One click opens the folder in VS Code, Cursor, Windsurf or Claude Code.
- **Goes on your phone.** Open the page there and choose "Add to Home Screen". It then opens like any other app, with the same vault.
- **Knows every tool.** Each service has a page with its login, the apps that use it, its keys in every environment, its price and links to its dashboard and to where you get a new key.
- **Maps each app.** Domains, repositories, environments and services are drawn as a diagram you can edit: drag boxes, connect them, add services from a list of more than 400 providers. Copy any diagram as Mermaid.
- **Stores `.env` files.** Paste a file and each key is linked to its service. Compare environments to see which keys are missing in production.
- **Stores key files.** Android keystores, Apple `.p8` keys and service accounts stay here instead of in a cloud drive.
- **Sorts your apps.** Websites, Android and iPhone apps, programs for computers, backends, extensions and games: the code says what each one is, and you can filter by it. Add your own categories, such as Work.
- **Knows what belongs together.** A website and its backend in two repositories are linked, with one click when a scan sees it.
- **Reads your accounts.** Connect GitHub, GitLab, Vercel, Netlify, Cloudflare, Supabase, Neon, Render, Railway, Fly.io, DigitalOcean, AWS and Sentry to see releases, broken builds, paused databases, open errors and vulnerable packages for each app. It only reads, and your tokens never reach the server.
- **Compares your host with your vault.** See which keys are saved here and missing on Vercel, Netlify, Cloudflare Pages, Render, Railway, Fly.io or DigitalOcean, before a release breaks, and which are only there. For Vercel and Netlify, one click copies those into the vault.
- **Adds up costs.** Open any line to see what it is made of: a service into the apps that share it, an app into its services. In several currencies, next to what GitHub, Vercel and AWS really charged, with what you may save.
- **Shows what AI costs you.** Connect OpenAI, Anthropic, OpenRouter and ElevenLabs to see each month by model and by app.
- **Shows it all on one dashboard.** First whether everything is all right, with a lamp for releases, security, keys, domains, money and the backup. Then where everything is, what it costs, a live map, a calendar of payments and expiry dates, and what changed. Drag the cards to where you want them, add others from a gallery, or take a ready-made dashboard for spending, income, projects, security, releases or one app.
- **Shows each app with its own icon.** A scan takes it from the project, for the web, phones and desktop apps. Or choose a picture, or take it from a website: `vibehangar icon my-app example.com`.
- **Shows who visits.** Connect Google Analytics, Search Console and Microsoft Clarity, and see next to each app how many people use it, how often Google shows it, and in how many visits a script failed. It warns you when nobody is counted any more, such as after a release that lost the script.
- **Shows what each app earns.** Connect Stripe with a key that may only read, and see subscriptions, payments, refunds and fees next to what the app costs. It warns you about a dispute that needs an answer, a payout that failed and a webhook that was turned off.
- **Finds the scripts in your pages.** Google Analytics, Tag Manager, Search Console, Microsoft Clarity, Hotjar, pixels and chat windows are often pasted into a page and written down nowhere. A scan lists them with their ids, so you can search for `G-…` and see which app it belongs to.
- **Keeps a log.** Who changed or read what, and when: you or one of your AI tools. It logs what happens in Vibehangar. It does not put a script into your apps, and it does not measure uptime.
- **Warns you.** Domains about to expire, paid services no app uses, keys missing in production, one key reused in several apps, failed releases, serious security alerts, and bills that are higher than you think.
- **Reminds you in your own calendar.** One file with the next 12 months of expiring domains, yearly payments and due tasks, for Google Calendar, Apple Calendar or Outlook. `vibehangar dates` lists them too.
- **Tells you which keys are dead.** `vibehangar keys` asks 25 services, such as OpenAI, Stripe, AWS and GitHub, whether your saved keys still work. Each key goes from your computer to the company that made it, and nowhere else.
- **Knows when your domains end.** One click asks the registry of each domain for its real end date, and where you bought it. It warns you about a domain that is about to be deleted.
- **Finds any key.** One page with every `.env` file, key, signing file and login of all your apps. Search, copy or download.
- **Finds keys that got out.** A scan looks for keys in Git, in old versions of files that Git still has, written out in the code, and in variables such as `NEXT_PUBLIC_…` that are sent to every visitor. It says what to do, also as a task for your AI tool, and it stops saying so once the key is replaced.
- **Stops a key before it gets into Git.** `vibehangar guard on ~/code` checks every commit in those projects, also the ones an AI makes, and stops it when there is a key in it. It works without the server, and nothing leaves your computer.
- **Works with any AI.** 27 MCP tools for Claude, Codex, Cursor, Copilot, Gemini CLI and others, also over HTTP or as plain commands. Apps can be attached to a chat as MCP resources, and five ready-made requests show up as slash commands in tools that support MCP prompts. An agent can save a key, create a random secret or write a `.env` file and only get the key names back.
- **Opens only for you.** Everything is encrypted on your device with your master password. Add a passkey to unlock with your fingerprint or face, and ask for a code from your phone in every new browser, so a stolen password is not enough. Or let the password work only in browsers you used, so nobody can try passwords on a stolen backup.
- **AI access has an off switch.** One click stops every AI tool, from any page. Turn it on for an hour and it goes off by itself.
- **Finds your apps.** Choose your projects folder in the web page, or point the command line at a folder, even your home folder. It finds every project in it, also a repository inside another one. It reads the stack, repository, `.env` files, services, domains and setup steps of each project.

| | |
|---|---|
| ![Dashboard with a lamp for each area, what needs you now and where everything is](docs/dashboard.png) | ![Variables of one environment](docs/variables.png) |
| ![What every app needs, and the keys still to get](docs/needs.png) | ![One phone app: Android and iPhone, keys, accounts and tools](docs/needs-app.png) |
| ![Every .env file, key, signing file and login in one place](docs/keys.png) | ![How an AI tool reaches your vault, and the one command that connects it](docs/connect.png) |
| ![Two weeks of releases, builds and errors, and the state of each app](docs/releases.png) | ![Vulnerable packages and keys to replace](docs/security.png) |
| ![One app: what needs you, where everything is, and what it costs in parts](docs/app.png) | ![Half a year of activity and the full log](docs/activity.png) |
| ![All apps and the services they share](docs/portfolio.png) | ![What you pay for, with one service opened into the apps that share it](docs/costs.png) |

## Try it

Needs Node 24 or newer. This starts a demo with made-up apps, and deletes it when you stop it.

```sh
git clone https://github.com/mariojgt/vibehangar && cd vibehangar
npm install && npm run build && npm run demo
```

## Install

### Docker

```sh
curl -fsSLO https://raw.githubusercontent.com/mariojgt/vibehangar/main/compose.yaml
docker compose up -d
docker compose logs vibehangar
```

The log shows a link. Open it, choose a master password and save your recovery key.

To update, run `docker compose pull && docker compose up -d`. To stay on one version, write its number in place of `latest` in the compose file, such as `ghcr.io/mariojgt/vibehangar:0.7.135`. The [releases](https://github.com/mariojgt/vibehangar/releases) say what changed in each.

### Portainer

1. Go to **Stacks**, then **Add stack**, and paste [`compose.yaml`](compose.yaml).
2. Deploy it, then open the container's log and follow the link.

The link starts with `http://localhost:7420`, which only works on the machine that runs the container. See the next section to open it from other devices.

### Without Docker

```sh
npm install && npm run build && npm start
```

### Open it from other devices

Browsers only allow encryption on HTTPS or `localhost`, so a plain `http://192.168…` address will not work. [`compose.https.yaml`](compose.https.yaml) adds HTTPS with Caddy:

```sh
DOMAIN=hangar.example.com docker compose -f compose.https.yaml up -d
```

It also explains how to do this on a home network without a public domain. Already have a reverse proxy? Point it at port 7420 and set `TRUST_PROXY=1`. Keep Vibehangar on a private network or VPN rather than the open internet.

### For several people

`HOSTED=1` turns one server into many separate vaults, each with its own address and password. See [Hosting](docs/HOSTING.md).

To put it online without a server of your own, run the same code on [Cloudflare](docs/CLOUDFLARE.md). Its free plan is enough to start.

### Your own copy of the page

Every web-based vault has one weak spot: the server sends the page that you type your password into. Whoever takes over the server could change that page. You can keep your vault on the live version, or on any other server, and run the page from your own copy of the code:

```sh
git clone https://github.com/mariojgt/vibehangar && cd vibehangar && npm install && npm run build
VAULT=https://vibehangar.com/v/u-the-code-of-your-vault npm start
```

Or with Docker: `docker run --rm -p 127.0.0.1:7420:7420 -e VAULT=https://vibehangar.com/v/u-the-code-of-your-vault ghcr.io/mariojgt/vibehangar`

Open the link that it shows and sign in as always. `VAULT` is the address of your vault without the `#` and what follows it. The server then only gets encrypted data, and the code only changes when you update it. Commands on the **Connect AI** page take the program from your copy too. A passkey belongs to one address, so use your password here or add another passkey. To open the page under a name of your own, such as `https://vault.example.com`, set `PUBLIC_URL` to it.

## Connect your accounts

Open **Accounts** in the web app and choose a provider. It links to the page where you create a token and says what to allow.

| | What you see | Costs | Token |
|---|---|---|---|
| GitHub | Builds, pull requests, Dependabot alerts, names of Actions secrets | Actions, Packages and other metered products | Read only |
| GitLab | Pipelines, merge requests, issues of projects on gitlab.com | | Read only |
| Vercel | Releases, addresses, domains, names of variables | Each project, on paid teams | Vercel has no read-only tokens |
| Netlify | Releases, addresses, plan, names of variables | Netlify does not share them | Netlify has no read-only tokens |
| Cloudflare * | Workers and Pages with their releases, failed builds, requests, databases, domains, names of variables | Your plans | Read only |
| Supabase * | Databases, plan, which free ones were paused | | Can be limited to reading |
| Neon * | Databases, how big they are and when they were last used, plan | | Neon has none that only read |
| Render * | Services, releases, names of variables, what is suspended | | Can be limited to reading |
| Railway * | Projects with their services, releases, addresses, names of variables | | Of one workspace. Railway has none that only read |
| Fly.io * | Apps, releases, machines and regions, addresses, names of secrets | | Read only, for one organization |
| DigitalOcean | Apps, releases, names of variables, servers, domains | Your invoices | Read only |
| Google Analytics | People, visits and pages in 28 days, and clicks and places in Google Search from Search Console | | Key file of a service account that may only look |
| Microsoft Clarity | Visits in the last 3 days, and how many had script errors or angry clicks | | One token for each project, read only |
| Stripe | What each app earns: subscriptions, payments, refunds, fees, payouts, disputes to answer, webhooks that were turned off | What Stripe keeps | A key that may only read. Keys that can move money are refused |
| AWS | Apps on the new AWS Amplify and on Amplify Hosting, in every region: releases, addresses, names of variables, hours of the database | Each service, last 12 months | A user that may only read. The form shows its policy |
| Sentry | Open errors, how often and for how many people | | Read only |
| OpenAI | Your projects | Each month by model and by project, last 12 months | An admin key. Normal keys cannot see costs |
| Anthropic * | Your workspaces | Each month by model and by workspace, last 12 months | An admin key. Anthropic has none that only read |
| OpenRouter | Your keys, and how much credit is left | Each month by model and by key, last 12 months | A management key, read only |
| ElevenLabs | Your plan, and how much of this month is used | The next bill | Read only |

\* These do not answer web pages, so the Vibehangar program on your computer asks them. That happens by itself when an AI tool uses it, at most every 6 hours, or when you run `node ~/.vibehangar/cli.mjs sync`. Set the program up under **Connect AI** first.

You can connect several accounts of the same service, such as your own GitHub and the one of a client. Give each a name, and every project says which account it is in. If you paste a token of an account that is connected already, it asks before doing anything. Below that, **Your other logins** lists the accounts that are only written down, by service, with the apps in each. That helps when you have three free accounts at one place.

Projects are matched to your apps by repository, the id of a script in the code such as `G-…`, address or name, and new ones become apps with one click. Data is read again every 6 hours while the web app is open, or with `cli.mjs sync`. The costs of AWS are read once a day, because Amazon charges $0.01 for each look.

## Connect your AI tools

Open **Connect AI** in the web app and paste the one command it shows. It does these steps, and the page also has a text with which your AI can do the setup for you:

```sh
mkdir -p ~/.vibehangar
curl -fsSL http://localhost:7420/cli.mjs -o ~/.vibehangar/cli.mjs
node ~/.vibehangar/cli.mjs login http://localhost:7420
```

The program is also [on npm](https://www.npmjs.com/package/vibehangar). This does the same, and works in every terminal on Windows too. Leave the address out if your vault is on vibehangar.com:

```sh
npx vibehangar@latest login http://localhost:7420
```

`login` opens your browser. Sign in there, check that the page shows the same code as your terminal, choose which AI tools on this computer to connect and what they may do, and choose **Connect**. On a computer without a browser, such as a server, create a token under **Connect AI** and use `login <address> --token`.

It adds Vibehangar to the settings of these tools, keeps everything else, and leaves a copy of the old file next to it. For a tool you install later, use `connect cursor`, or `connect --all` for everything it finds. `connect` shows the list. `node ~/.vibehangar/cli.mjs update` gets the newest program from your server.

When the access ends, or a tool was connected before you signed in, you need no terminal: the next time the AI tool uses Vibehangar, your browser opens and asks "Let Cursor use your vault?".

| AI tool | How |
|---|---|
| Claude Code, Claude Desktop, Codex and the ChatGPT desktop app, Cursor, GitHub Copilot and VS Code, Gemini CLI, Grok Build, OpenCode, Devin Desktop (Windsurf), Kiro, Cline, Zed | `connect <name>` sets it up |
| JetBrains AI Assistant, LM Studio, Goose, and anything else with MCP settings | `connect <name>` prints what to paste. Use `connect other` for a tool that is not listed |
| n8n, Open WebUI, tools in a container | `mcp --http` runs the server at a local address, with a key |
| ChatGPT on the web | OpenAI's [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels), with `node /full/path/cli.mjs mcp` as the command |
| An AI that can only run commands | `tools` lists the same tools, `call <name> '<json>'` uses one |

All of them can share one token. The activity log shows which tool made each change, such as "Cursor (My computer)".

Then ask: *"Scan my projects folder with Vibehangar, show me what you found, then save it."*

To make your agent keep it up to date, add this to your `CLAUDE.md` or `AGENTS.md`:

```md
Before working on a project, call get_app in Vibehangar with the project folder.
When you add a service, environment variable, domain or environment, record it there too.
Get .env files with write_env_file. Never print secret values.
```

Each token has its own access level:

| Secret values | What the AI can do |
|---|---|
| No access | Read names, services, costs, releases and alerts. It never receives the key that decrypts values. |
| Use, without showing them | Also save values and write `.env` files. The tools return key names only. |
| Show values | Also read values into the conversation, which usually sends them to the AI provider. |

Turn a single token off under **Connect AI**, or all of them with the **AI access** switch in the side bar. The server refuses every request while it is off, so an AI tool cannot work around it or turn itself on again. What a tool already read, and `.env` files it already wrote, stay where they are.

"Use, without showing them" keeps secrets out of the conversation by default, but it is not a wall. An agent that can read your files can open a `.env` it just wrote, and one that can run commands can read the token from `~/.vibehangar`. Use "No access" for agents you do not trust with your keys.

## Command line

```
node ~/.vibehangar/cli.mjs scan ~/code                       # look, save nothing
node ~/.vibehangar/cli.mjs scan ~/code --save                # save it, encrypted
node ~/.vibehangar/cli.mjs icon my-app example.com           # give an app its picture, here from a website
node ~/.vibehangar/cli.mjs guard on ~/code                   # stop commits that have a key in them
node ~/.vibehangar/cli.mjs env pull my-app production        # write the .env file
node ~/.vibehangar/cli.mjs env update my-app production      # put new values into the one that is there
node ~/.vibehangar/cli.mjs env push my-app production        # save the .env file
heroku config -a shop | node ~/.vibehangar/cli.mjs env push shop production -f -   # or from the tool of a host: text, JSON, YAML
node ~/.vibehangar/cli.mjs run my-app local -- npm run dev   # no .env file on disk at all
node ~/.vibehangar/cli.mjs check                             # what every app still needs
node ~/.vibehangar/cli.mjs check my-app                      # the details, and whether this computer can run it
node ~/.vibehangar/cli.mjs todo                              # what needs attention now, the most urgent first
node ~/.vibehangar/cli.mjs live                              # releases, builds, alerts and errors of each app
node ~/.vibehangar/cli.mjs sync                              # read connected accounts again
```

With `npm install -g vibehangar` you can write `vibehangar` in place of `node ~/.vibehangar/cli.mjs`.

It refuses to write secrets where git would commit them.

## Back it up

**Settings > Download backup** gives you one encrypted file. **Set up daily backups**, right below it, lets your computer or server save the same file every day. The program for that gets a token that can only download the encrypted file and opens nothing. It keeps two weeks of backups, and one of each month for a year. To restore it, start an empty Vibehangar and choose **Restore from a backup file**. AI tokens come back turned off, in case you revoked one since, so turn on the ones you still use under **Connect AI**. Without your master password or recovery key nobody can open it, including you, so keep the recovery key somewhere else.

The same file moves your vault between your own server and a hosted one, in both directions: **Settings > Backup** shows the steps. Apps, keys, files, accounts and costs come along. The log, older values and deleted items stay behind, and you add passkeys and the code from your phone again, because those belong to one address.

## Coming from App Tracker

Vibehangar was called App Tracker until version 0.4. Your vault, password, recovery key, AI tokens and backups keep working.

1. Download a backup under **Settings**.
2. Replace `compose.yaml` with the new one, in the same folder or the same Portainer stack. Docker finds your vault by that name.
3. Run `docker compose up -d --remove-orphans`, which also removes the old container. In Portainer, turn on **Prune services** when you update the stack.
4. Run the commands under **Connect AI** again. AI tools that are already connected keep working until you do, and `connect --all` gives them the new name. If you allowed single tools by name, allow them again, because `mcp__app-tracker__` becomes `mcp__vibehangar__`.

## Settings

| Variable | Default | |
|---|---|---|
| `PORT` | `7420` | |
| `HOST` | `127.0.0.1` (`0.0.0.0` in Docker) | Address to listen on |
| `DATA_DIR` | `./data` (`/data` in Docker) | Where the database is |
| `PUBLIC_URL` | `http://localhost:7420` | Used in the first-start link. With an `https://` address, browsers are also told to never open it without encryption |
| `SETUP_CODE` | random | Code needed to create the vault |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy |
| `TLS_CERT_FILE`, `TLS_KEY_FILE` | | Serve HTTPS directly |
| `HOSTED`, `SIGNUPS`, `MAX_VAULT_MB` | off | [Many vaults on one server](docs/HOSTING.md) |

## Good to know

- Each vault has one owner. Several people cannot share one.
- What an app needs is worked out from its code, so it can be wrong. Mark what does not apply, and it stays hidden.
- Store versions come from your code, not from Google Play or the App Store.
- Vibehangar contacts other services only for accounts you connect, and when you ask for it: the end date of a domain, or whether your keys still work. It does so from your browser or computer, never from the server. Other prices and all exchange rates are typed in by you.
- It has not had an independent security audit. Read [how the encryption works](docs/SECURITY.md) before you trust it with production keys.

## Your responsibility

Everything you save is encrypted on your device first, and the server only stores the encrypted version. Nobody but you can open it, so nobody else can rescue it either. You are responsible for your password, recovery key, backups and the keys you store.

Vibehangar is provided as is, without warranty, and its makers are not liable for lost, leaked or misused keys, as far as the law allows. The app shows the [full terms](shared/legal.ts) when you create a vault and under **Settings**. The [license](LICENSE) applies to the code.

## Tests

```sh
npm test          # encryption, server, connectors, command line and all 27 MCP tools, each run as a real process
npm run build && npm run test:ui   # the web app in your installed Chrome, with an accessibility check of every page
cd cloudflare && npm install && npm test && npm run test:ui   # all of it again on Cloudflare's runtime
```

## More

[Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) · [Hosting](docs/HOSTING.md) · [Cloudflare](docs/CLOUDFLARE.md) · [npm](docs/NPM.md) · `npm run dev` for development

MIT license. Provider logos come from [Simple Icons](https://simpleicons.org) and belong to their owners.
