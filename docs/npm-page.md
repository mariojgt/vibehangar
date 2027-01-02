# Vibehangar

Every app you build in one place: repositories, environments, `.env` keys, services, domains, signing files and costs. End-to-end encrypted, so the server only ever sees encrypted data.

This is the program for your computer. It is the command line, and the MCP server through which AI tools such as Claude Code, Cursor, Codex and Copilot use your vault. Everything is decrypted here, on your computer.

## Start

```sh
npx vibehangar@latest login
```

Your browser opens [vibehangar.com](https://vibehangar.com), where you sign in and choose which AI tools on your computer may use your vault. If you run [your own server](https://github.com/mariojgt/vibehangar#install), put its address behind `login`. It needs Node 22 or newer.

After that the program is in `~/.vibehangar/cli.mjs`, where your AI tools start it. To have the short command `vibehangar` as well:

```sh
npm install -g vibehangar
```

## What it can do

```sh
vibehangar scan ~/code --save               # find your projects with their keys, services and domains
vibehangar env pull my-app production       # write the .env file
vibehangar run my-app local -- npm run dev  # no .env file on disk at all
vibehangar check                            # what every app still needs
vibehangar todo                             # what needs attention now
vibehangar guard on ~/code                  # stop commits that have a key in them
vibehangar connect                          # the AI tools on this computer
vibehangar --help                           # everything else
```

## Where your keys are

- They are encrypted on your computer before they are sent. The server cannot read them, and neither can whoever runs it.
- You choose for each computer whether it may change things, and whether AI tools may see values, only use them, or neither.
- The program has no dependencies and runs nothing while it is installed. It talks to your server, and to other services only when you connect them or ask for something there.

[Website](https://vibehangar.com) · [How it works](https://vibehangar.com/how-it-works) · [Code](https://github.com/mariojgt/vibehangar) · [Security](https://github.com/mariojgt/vibehangar/blob/main/docs/SECURITY.md)

MIT license. The packages that are built in are listed in `THIRD-PARTY.txt`.
