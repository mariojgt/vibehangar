# App Tracker

Keep track of every app you build: where the code is, where it runs, which services it uses, what is in its `.env`, when its domain expires and what it costs. You edit it in a web app. Your AI tools read and update it over MCP.

It runs on your own machine, and everything is encrypted before it reaches the server.

![A map of one app with its domain, environments, services and prices](docs/map.png)

## What it does

- **Maps each app.** Domains, repositories, environments and services are drawn as a diagram you can edit: drag boxes, connect them, add services from a list of 87 providers. Copy any diagram as Mermaid.
- **Stores `.env` files.** Paste a file and each key is linked to its service. Compare environments to see which keys are missing in production.
- **Stores key files.** Android keystores, Apple `.p8` keys and service accounts stay here instead of in a cloud drive.
- **Adds up costs.** Per app, type and service, in several currencies. Shared services are split between the apps that use them.
- **Warns you.** Domains about to expire, paid services no app uses, keys missing in production, one key reused in several apps.
- **Works with AI.** 19 MCP tools. An agent can save a key, create a random secret or write a `.env` file and only get the key names back.
- **Finds your apps.** Point the scanner at a folder and it reads the stack, repository, `.env` files, services, domains and setup steps of each project.

| | |
|---|---|
| ![Overview with monthly cost and warnings](docs/overview.png) | ![Variables of one environment](docs/variables.png) |
| ![All apps and the services they share](docs/portfolio.png) | ![Costs by app and service](docs/costs.png) |

## Try it

Needs Node 24 or newer. This starts a demo with made-up apps, and deletes it when you stop it.

```sh
git clone https://github.com/mariojgt/app-tracker && cd app-tracker
npm install && npm run build && npm run demo
```

## Install

### Docker

```sh
curl -fsSLO https://raw.githubusercontent.com/mariojgt/app-tracker/main/compose.yaml
docker compose up -d
docker compose logs app-tracker
```

The log shows a link. Open it, choose a master password and save your recovery key.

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
DOMAIN=tracker.example.com docker compose -f compose.https.yaml up -d
```

It also explains how to do this on a home network without a public domain. Already have a reverse proxy? Point it at port 7420 and set `TRUST_PROXY=1`. Keep App Tracker on a private network or VPN rather than the open internet.

## Connect your AI tools

Open **Connect AI** in the web app, create a token and run the commands it shows:

```sh
mkdir -p ~/.app-tracker
curl -fsSL http://localhost:7420/cli.mjs -o ~/.app-tracker/cli.mjs
node ~/.app-tracker/cli.mjs login http://localhost:7420
claude mcp add --scope user app-tracker -- node ~/.app-tracker/cli.mjs mcp
```

Then ask: *"Scan my projects folder with App Tracker, show me what you found, then save it."*

To make your agent keep it up to date, add this to your `CLAUDE.md` or `AGENTS.md`:

```md
Before working on a project, call get_app in App Tracker with the project folder.
When you add a service, environment variable, domain or environment, record it there too.
Get .env files with write_env_file. Never print secret values.
```

Each token has its own access level:

| Secret values | What the AI can do |
|---|---|
| No access | Read names, services and costs. It never receives the key that decrypts values. |
| Use, without showing them | Also save values and write `.env` files. The tools return key names only. |
| Show values | Also read values into the conversation, which usually sends them to the AI provider. |

"Use, without showing them" keeps secrets out of the conversation by default, but it is not a wall. An agent that can read your files can open a `.env` it just wrote, and one that can run commands can read the token from `~/.app-tracker`. Use "No access" for agents you do not trust with your keys.

## Command line

```
node ~/.app-tracker/cli.mjs scan ~/code                       # look, save nothing
node ~/.app-tracker/cli.mjs scan ~/code --save                # save it, encrypted
node ~/.app-tracker/cli.mjs env pull my-app production        # write the .env file
node ~/.app-tracker/cli.mjs env push my-app production        # save the .env file
node ~/.app-tracker/cli.mjs run my-app local -- npm run dev   # no .env file on disk at all
```

It refuses to write secrets where git would commit them.

## Back it up

**Settings > Download backup** gives you one encrypted file. To restore it, start an empty App Tracker and choose **Restore from a backup file**. Without your master password or recovery key nobody can open it, including you, so keep the recovery key somewhere else.

## Settings

| Variable | Default | |
|---|---|---|
| `PORT` | `7420` | |
| `HOST` | `127.0.0.1` (`0.0.0.0` in Docker) | Address to listen on |
| `DATA_DIR` | `./data` (`/data` in Docker) | Where the database is |
| `PUBLIC_URL` | `http://localhost:7420` | Used in the first-start link |
| `SETUP_CODE` | random | Code needed to create the vault |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy |
| `TLS_CERT_FILE`, `TLS_KEY_FILE` | | Serve HTTPS directly |

## Good to know

- One vault, one owner. There are no user accounts or teams.
- You type in prices and exchange rates yourself. App Tracker never contacts your providers or any other service.
- It has not had an independent security audit. Read [how the encryption works](docs/SECURITY.md) before you trust it with production keys.

## Tests

```sh
npm test          # encryption, server, command line and all 19 MCP tools, each run as a real process
npm run build && npm run test:ui   # the web app in your installed Chrome, with an accessibility check of every page
```

## More

[Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) · `npm run dev` for development

MIT license. Provider logos come from [Simple Icons](https://simpleicons.org) and belong to their owners.
