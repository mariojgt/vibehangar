# Hosting Vibehangar for several people

This page is about your own server with Docker. It needs no email address and no email service: people sign in with a username and their master password. To run it on Cloudflare instead, see [Cloudflare](CLOUDFLARE.md).

Normally Vibehangar holds one vault for one person. With `HOSTED=1` one server holds many, for a team, friends or customers. Each vault has its own address, a random code, and its own password, recovery key, AI tokens, log and database file. Nobody can see another vault, and you as the operator cannot read any of them.

```mermaid
flowchart LR
  ana["Ana's browser and AI tools"] -->|/v/u-7kq…/| server
  ben["Ben's browser and AI tools"] -->|/v/u-x3m…/| server
  subgraph server["Vibehangar with HOSTED=1"]
    front["Front page<br/>new account, sign in"]
  end
  server --> a[("vaults/u-7kq…/vault.db<br/>encrypted with Ana's keys")]
  server --> b[("vaults/u-x3m…/vault.db<br/>encrypted with Ben's keys")]
```

## Start it

You need a server with Docker and a domain that points to it.

```sh
curl -fsSLO https://raw.githubusercontent.com/mariojgt/vibehangar/main/compose.hosted.yaml
DOMAIN=hangar.example.com docker compose -f compose.hosted.yaml up -d
docker compose -f compose.hosted.yaml logs vibehangar
```

The log shows an invitation link for the first vault. To invite five more people, with a link that works for 30 days:

```sh
docker compose -f compose.hosted.yaml exec vibehangar node server/invite.ts 5 30
```

To try it on your own computer without Docker: `HOSTED=1 npm start`.

## Settings

| Variable | Default | |
|---|---|---|
| `HOSTED` | off | Set to `1` to hold many vaults |
| `SIGNUPS` | `invite` | `invite` needs an invitation, `open` lets anyone create an account, `closed` takes no new ones |
| `NEW_PER_DAY` | no limit | With `open`: how many new accounts fit in 24 hours, from everybody together |
| `MAX_VAULT_MB` | `200` | Size limit for each vault, files included |

The settings from the README work too. `SETUP_CODE` is ignored, because each vault gets its own.

## What it does by itself

- Usernames that were taken but never set up are freed after a day.
- One network address can create five accounts an hour. Wrong passwords and invitations are slowed down after five tries.
- The sign-in does not say whether a username exists, and only the right password gets the address of the vault.
- Up to version 0.7.113 the address of a vault was its username. Those vaults get a random address when you update, and stay in the same folder. AI tools that were connected keep working. Everybody else signs in with the username.
- Databases nobody has used for an hour are closed, so many quiet vaults cost little memory.
- Owners download their own backup and can delete their vault under **Settings**. Deleting removes its files at once.

## What you should know before you let others in

- **You cannot reset a password.** Someone who loses both the password and the recovery key has lost the vault.
- **People have to trust the code you serve.** You cannot read a stored vault, but whoever controls the server could change the web app so that it leaks the next password typed into it. Keep the server patched and limit who has access.
- **You can see some things:** usernames, IP addresses in your proxy's log, when a vault is used, how big it is, and the names of AI tokens. See [Security](SECURITY.md).
- **Back up the whole data folder.** Stop the container first or use a snapshot, so the database files are complete.
- **Everyone accepts the same terms.** People see them when they create a vault. The text is in [`shared/legal.ts`](../shared/legal.ts). Have someone qualified check it before you charge money.
- **The privacy policy describes vibehangar.com.** It is in the same file. If you let others in, change it to say who you are, which companies you use and how to reach you.
- **Consent is recorded.** The server keeps which version of the terms the owner of a vault accepted, and when. Change `TERMS_VERSION` when you change the terms, and everyone is asked again.
- **There is no billing or admin page.**
- It has not had an independent security audit.

## Moving a vault

A backup works both ways. Download it under **Settings**, create an empty vault on the other server and choose **Restore from a backup file**. AI tokens stay off until their owner turns them on.
