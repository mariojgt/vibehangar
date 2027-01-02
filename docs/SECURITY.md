# Security

## What the server can see

| Stored encrypted | Stored readable |
|---|---|
| App, service and domain names, costs, notes, links, tasks | Number of records, their size and when they changed |
| Variable names and values | Token names, access levels, last use, and which AI tool used them, such as "Cursor" |
| File names and contents | Activity log: which token touched which record id |
| Provider tokens, and everything read with them: releases, alerts, costs | Which records are refreshed copies of provider data |
| The vault keys | Password settings (Argon2id cost and salt) |
| | Names and last use of your passkeys |
| The key that your browsers keep, if the password only works there | If you ask for a code from your phone: the secret that makes the codes |
| | Sessions, stored hashed, with the kind of browser, such as "Chrome on Mac", and for about an hour the address of a device that entered a wrong password |

Someone who steals the database or a backup has to guess your master password, and each guess costs 64 MB of memory and three Argon2id passes. With [the password only in browsers you used](#the-password-only-in-browsers-you-used) turned on, there is nothing to guess at all.

## Keys

```mermaid
flowchart TD
  pw["Master password"] -->|Argon2id| pk["Stretched key"]
  pk -->|HKDF| pa["Sign-in value<br/>sent to the server, stored hashed"]
  pk -->|HKDF| pw2["Wrapping key<br/>never leaves the client"]
  rk["Recovery key<br/>160 random bits"] -->|HKDF| rw["Wrapping key"]
  tk["AI token<br/>256 random bits"] -->|HKDF| tw["Wrapping key"]
  ps["Passkey<br/>256 bits from your device"] -->|HKDF| sw["Wrapping key"]
  pw2 --> mk["Metadata key"] & sk["Secret key"]
  rw --> mk & sk
  sw --> mk & sk
  tw --> mk
  tw -.->|only with secrets access| sk
```

- Two random 256-bit keys encrypt everything with AES-256-GCM and a fresh nonce each time.
- The record id and slot are part of the authentication, so the server cannot swap one value for another record's value. Tokens of connected accounts have a slot of their own, so nobody can dress up a variable as an account to have it sent somewhere.
- The master password goes through Argon2id together with 16 random bytes that are different for every vault, the salt. So two people with the same password get different keys, and nobody can prepare a list in advance. A username or email address in its place would be weaker, because others know it, and changing it would lock you out.
- The password, recovery key, each passkey and each token hold their own wrapped copy of the keys. Changing the password does not re-encrypt anything.
- **Settings → New encryption keys** replaces both keys. Your browser encrypts every record, older version and file again, and checks that each one opens before it is sent. The server keeps the new copy apart and swaps old for new in one step, only when all of it has arrived. A browser that closes halfway changes nothing. Afterwards the old keys, all AI tokens, all passkeys, the old recovery key and all other sign-ins open nothing.
- A token without secrets access gets no copy of the secret key. That limit is enforced by encryption as well as by a server check. If it may edit, it can still rename and move variables, and everything it does is in the log and the history. Before it writes over a `.env` file with a value that is saved nowhere, the whole old file is saved in the app, so a wrong folder costs nothing.
- The client refuses password settings below a safe minimum, so a hostile server cannot ask for an easy-to-guess sign-in value.

## Passkeys

- A passkey opens the vault with a fingerprint, a face or a security key. Your device derives a 256-bit secret for this website from it (the WebAuthn `prf` extension), only after it has checked that it is you. The browser splits that secret like the others: a sign-in value, stored hashed, and a wrapping key that never leaves the browser.
- Adding one needs the master password, so an open page is not enough. Removing one ends every sign-in that was made with a passkey.
- A passkey belongs to an address, not to one program on it. At `localhost` every project you run could ask for the passkey you made there, so confirm it only on the Vibehangar page. On your own domain, do not let strangers put pages on a subdomain of the one your vault is on.
- Signing in with the recovery key allows one change: a new password. Passkeys are removed with it. So a stolen recovery key cannot quietly become another way in, because your old password stops working and you notice.
- It cannot be given to a fake website with another address, because the browser only uses it on the one it was made for.
- Apple, Google and password managers copy passkeys between devices. Whoever controls such an account could then open the vault, so protect that account as well as the vault.
- Backups do not contain passkeys. After restoring one, add them again.

## A code from your phone

**Settings → Code from your phone** asks for more than the password: a browser that is new here also needs the six numbers that an authenticator app shows (RFC 6238). Without them the server does not hand out the encrypted vault, so a password that somebody found or guessed is not enough.

- A browser that gave a code is not asked again for 30 days. It makes up a long random value that stands for the code from then on. That value opens nothing without the password, and the server only stores its hash. A new password, new encryption keys and **Lock all other devices** take it back from every other browser.
- Each code works once. Wrong codes are counted for the whole vault and not per address, so somebody with many addresses gets no extra tries. After four, each further one has to wait longer, up to 15 minutes, until a code is right. Browsers that gave a code before, passkeys and the recovery key keep working meanwhile.
- The answer is the same when the password is wrong, when the code is wrong and when it came too soon. When the password was right and only the code was wrong, the log says so, and you are told at the next sign-in, because then somebody knows your password.
- Turning it on or off needs the password. Turning it on ends every other sign-in, so that nobody who got in with the password alone can stay.
- The recovery key opens the vault without a code, for when the phone is gone, and turns this off when you choose the new password. Keep that key somewhere else than the password.
- A passkey needs no code, because it already is something you have. Passkeys that were added before you turned this on keep working, so look at the list and remove any you do not know.
- It protects the sign-in and not the data itself: the server has to know the secret to check a code, so it does not help against somebody who has the database or a backup. Against that only a strong master password helps.
- Backups do not contain it. After restoring one, turn it on again.

## The password only in browsers you used

A password is the one part of this that a person can think of, so it is the one part that somebody with a stolen copy can try to guess. **Settings → Where your password works** takes that away. Your browser makes 256 random bits, the browser key, and mixes them into the password after Argon2id. The sign-in value and the wrapping key then depend on both, so a stolen database or backup cannot even show whether a password is right.

- **Each browser you use keeps the browser key.** The server has it only encrypted with the vault's own secret key, and hands it to the owner after signing in. AI tools never get it.
- **A new browser needs your recovery key next to the password, once,** or a passkey. Turning this on asks for the recovery key and the server checks it, so nobody can lock themselves out by not having it.
- **Forget all other browsers** makes a new browser key. Use it when you lost a computer.
- **Turning it off** leaves a proof that only somebody with the browser key can make. Browsers that still keep the key look for that proof, so a hacked server cannot simply claim that it is off and get a password that it can try.

What it does not do: backups made before you turned this on can still be guessed, so delete the ones you no longer need. Somebody with both a stolen copy and one of your browsers can guess again, and a new browser sends a sign-in value made of the password alone when you try it there without the recovery key. The server answers that it is wrong and does not save it.

## Connected accounts

- The tokens of connected accounts are stored in the secret slot, like the value of a variable.
- The browser, command line or MCP server on your computer calls the provider directly. The Vibehangar server never receives a token or an answer in readable form.
- Cloudflare, Supabase, Neon, Render, Railway, Fly.io and Anthropic do not answer web pages. The program on your computer asks them, when an AI tool uses it or when you run `sync`. Our server could pass these questions on, but then it would see the tokens, so it does not.
- The web app's content policy allows requests to the API addresses of the other providers and to the registries of domains, and nothing else, which also limits where injected code could send data.
- Google gives no token but a key file. The web app keeps only the private key, its id and the address of the service account. A request for a pass of one hour is signed on your side, and only asks for reading. The key itself is never sent, not even to Google, and an address written in the file is never used.
- Of visitors only totals are read: people, visits and pages for each site, and clicks from Google Search. Nothing about one person, and no addresses of pages. Microsoft Clarity does not say which site a token belongs to, so the addresses of its pages are read once. Only the host names are kept.
- Of Stripe only keys with limited permissions are accepted, and the connect form asks for reading only. A full key (`sk_`) can move money, so it is refused before it is sent or saved. Every request only reads. Subscriptions are read to add them up, and only totals for each product and month are saved: no names, no email addresses, no cards and no single payments. Of webhooks only the host names are kept.
- What AI costs can only be read with an admin key at OpenAI and Anthropic, and a management key at OpenRouter. Those cannot use a model. OpenRouter has ones that only read. Anthropic does not, so a stolen one could change members and keys there. Give it an end date. Normal keys of OpenAI and Anthropic are refused before they are sent. Only totals for each month, model and project are kept, and no texts are ever asked for. The web app may only contact the addresses that say what was spent, and not the ones that take texts or files.
- AWS requests are signed on your side. The secret access key itself is never sent, not even to AWS. AWS Amplify sends the values of variables along with their names. Only the names are kept.
- Cloudflare sends the values of a Worker's plain variables along with their names, and who made each release. Only the names of the variables are kept, and nobody's name or email address. Secrets are never sent, because Cloudflare shows them to nobody.
- Vibehangar only reads. Vercel and Netlify have no read-only tokens, so a stolen one could change things there. Give them an end date. Supabase and Render have tokens with and without limits, so choose one that can only read.
- Railway and Neon have no tokens that only read, so keep those nowhere else. Railway is only asked for the names of variables, and Neon never for a password.
- Cloudflare Pages, Render, Fly.io and DigitalOcean send names of variables, and some send the values along. Those are dropped before anything is saved. Fly.io only sends the values of secrets when it is asked for them, and Vibehangar never does.
- An AI token needs "edit" and "use secret values" to refresh accounts. The tools return project names, commit titles and error titles, which were written by others. The tools tell the agent to treat them as data.

## Testing keys

`vibehangar keys` and the tool `test_keys` ask services whether your keys still work.

- Nothing is asked until you, or an AI tool with "use secret values", say so.
- A key goes straight from your computer to the company that made it. Which one that is comes from the look of the key, such as `npm_` for npm. Where several companies give out keys that look the same, such as `sk_live_` with 24 characters, the name of the variable has to say whose it is too. A key that looks like nothing known is not sent anywhere. That includes GitLab and Sentry, because people run those themselves, and GitHub tokens that are named after an Enterprise server or stored next to its address.
- "Refused" and "works" are only saved when the answer clearly says so. Anything else, such as a limit, a blocked address or an unknown error, counts as no answer.
- An AWS key has two halves. Only the first one travels, and the second one signs the question on your computer. Nothing is asked when the same environment has the address of another company's storage.
- The request only reads something harmless, such as the name of the account. It does not follow redirects, and the answer is thrown away. Only "works" or "refused" and the time are saved, encrypted.
- Most services write down when a key was used and from where, so a test shows up there. Telegram takes the key as part of the address.

## Daily backups

A token for daily backups can download the encrypted backup and nothing else. It holds no keys, and the switch for AI access does not stop it. Whoever steals it has what somebody with a stolen backup has: they still need your master password. Remove it under **Settings** to stop it.

## AI tools on your computer

`login` lets the program on your computer in through your browser, so that nobody has to copy a token:

1. The program makes a key pair for this one time, listens on `127.0.0.1`, and opens the web app with the public half behind the `#` of the address. Browsers do not send that part to a server.
2. You sign in as always. The page shows which computer asks, and a code that your terminal shows as well. If the program found AI tools that are not connected yet, you choose which ones it may set up. Nothing is made or changed until you choose **Connect**.
3. The page makes the token, encrypts it so that only that program can open it (ECDH P-256, HKDF, AES-256-GCM), and sends it to the program on the same computer. The server gets the same as for any other token: a hashed sign-in value and wrapped keys.

The page sends the answer to `127.0.0.1` and nowhere else, so a link from a stranger leads nowhere. The link in your terminal works once. An answer is refused if it belongs to another request, or names another site than the one that was opened. What is left: a program that already runs on your computer under your name can do what you can, here as everywhere.

An AI tool can start the same when this computer is not connected, or its access ended. The page then names the tool, and the tool tells you the code. It gets an answer only after you agreed with your password or passkey. After **Cancel** it does not open the browser again until you restart it, so it cannot wear you down. On a computer without a browser, or with a login from a variable, it only says what is wrong.

Vibehangar has no MCP address on the internet to sign in to, as some other services have. Such a server would have to open your vault to answer, and then it could read your keys.

- `mcp --http` decrypts on your computer like the normal MCP server. It listens on 127.0.0.1 only, asks for a key, and refuses requests that come from a web page on another site. The key is in `~/.vibehangar/http-key`, readable only by you.
- The owner can turn off one token, or everything that uses a token. The server checks this on every request, before anything else, and only the owner's own session can change it. A token that is off gets the same answer for every request.
- `connect` writes the path of the program into the settings of your AI tools. The token stays in `~/.vibehangar/config.json`.
- The log names the AI tool that made a change. The tool says its own name, so the name of the token is always shown next to it.

## Keys that got out

`vibehangar scan` and the AI tool `scan_project` also look for keys of a project in places where other people may see them:

- in files that are in its Git repository, or that Git would add with the next commit
- in older versions of its `.env` files and signing keys that Git still has. This counts only while the key is in use: the scan compares the old values with the ones in your `.env` files now
- written out in the code, in settings and in documents: every key from your `.env` files, and about thirty well-known kinds of keys by what they look like
- in variables whose name makes a build copy them into the page or the app, such as `NEXT_PUBLIC_OPENAI_API_KEY` or `VITE_STRIPE_SECRET_KEY`

The comparison happens on your computer, in the program you started or in the page where you chose a folder. The page cannot look into older versions; only the command line and AI tools do. When Git does not answer, or is set up in a way that the page cannot read, the result says what was not checked, and what was found there before stays on the list. What is saved are names and places, such as `STRIPE_SECRET_KEY in src/pay.ts:12`, never a key, and that is encrypted like everything else. Keys that are made to be public, such as a Stripe publishable key, do not count.

It does not find everything. Files larger than 400 KB, tests and packages are not read, a key that was written in the code and is gone from there is not looked for in the history, and a key of an unknown kind is only found when it is in a `.env` file of the project.

`vibehangar guard on` stops a key before it gets there. It adds a check to the Git repositories in a folder that runs before every commit, and looks at the lines that the commit adds: the keys from your `.env` files, the well-known kinds, `.env` files and signing keys. It also reads files that Git takes for binary, and text in UTF-16. It leaves out pictures, sound, video, fonts, archives and programs, and in a very large commit everything that Git does not take for text. It needs no connection and sends nothing. A repository with hooks of its own is not changed; you get the line to add. Everybody who commits can go around a Git hook with `--no-verify`, so it helps against mistakes and not against somebody who wants to do it. If the check cannot run, it says so and lets the commit through.

## Several vaults on one server

People sign in with a username and their master password. Nothing outside says who has an account or where a vault is:

- **The address of a vault is a random code** of 100 bits, such as `/v/u-7kq…/`. It does not contain the username, and nobody can guess it. To an address without a vault the server answers in the same way, whatever it is.
- **The sign-in gives one answer** for a username that does not exist, a wrong password, a wrong recovery key and a missing code from your phone. Only when everything is right does it say where the vault is. What the browser needs before it can check a password, the salt, is made up for usernames that do not exist, and always the same for each.
- **Guessing gets slow in three ways.** After five wrong tries for a username from one network address, after 30 for a username from everywhere together, and after 30 from one address for any username, each further one has to wait longer, up to 15 minutes. Somebody who keeps trying can hold up the sign-in with your username in that way. Your own browsers remember the address of your vault and are not held up, and neither are your AI tools.
- **Signing up is the exception.** It has to say that a username is taken. One network address can ask that 20 times an hour. So do not choose a username that tells something private.

What really counts is still the password: easy ones are refused when you choose yours, and one that you use nowhere else cannot come from a list of stolen passwords. With **Code from your phone** even the right password is not enough on a new device. The sign-in needs no email address, so nobody can reset a password by email either.

There is no server key, such as the `APP_KEY` of Laravel, and it would protect less than what is here. Whoever has such a key can read everything, and it lies on the same server as the data. Here each vault has its own two random keys. They are made in the browser, and the server only gets them wrapped with something that it never sees: the master password, the recovery key, a passkey or a token.

A server on Cloudflare can ask for an email address instead. It then also stores the email address of each account, in readable form, next to the made-up name of its vault. Resend receives the address and the code to deliver it. Codes are stored hashed, and so are the counters that limit them. The address proves nothing about the password: the vault still opens only with the master password or the recovery key. See [Cloudflare](CLOUDFLARE.md#accounts-with-an-email-address).

With `HOSTED=1` each vault has its own database file, keys, sessions, tokens and failed-password limit. A session or token from one vault is refused by every other. Invitations are stored hashed. See [Hosting](HOSTING.md) for what the operator can see.

## Where the program comes from

The server runs on Node's own modules and nothing else. What the web app and the command-line program use is built in and locked to exact versions, and no package may run a program of its own while it is installed. GitHub checks the code and the packages for known problems on every change and every Monday.

Each Docker image carries a signed note that says which commit it was built from. To check one:

```
gh attestation verify oci://ghcr.io/mariojgt/vibehangar:latest --repo mariojgt/vibehangar
```

The program for your computer comes from your server, or from npm as [`vibehangar`](https://www.npmjs.com/package/vibehangar). Both have the same file. The one on npm is built and published by GitHub, with a signed note of the commit it was built from, and no password or token for npm is kept anywhere. Take that one if you do not want to depend on the server for the program that opens your vault. To check it:

```
npm install vibehangar && npm audit signatures
```

The program on your computer never replaces itself. When the server has a newer one it says so, at most once a day, and `vibehangar update` gets it from there. It starts the new one before it takes the place of the old one.

The live site can be checked too. `https://vibehangar.com/build.json` says which commit it runs. Every day GitHub builds that commit and compares each file, and everything that is sent along with it, with what the site really sends. It also fails when the site is more than 30 days behind. The result is public under [Actions](https://github.com/mariojgt/vibehangar/actions/workflows/live.yml). To check it from your own computer:

```
git clone https://github.com/mariojgt/vibehangar && cd vibehangar
git worktree add ../vibehangar-live <the commit from build.json>
(cd ../vibehangar-live && npm ci --ignore-scripts && npm run build --prefix cloudflare)
node scripts/check-site.ts https://vibehangar.com ../vibehangar-live/cloudflare/dist/public <the name of your vault>
```

The name of your vault is the part after `/v/` in its address, such as `u-7kq…`. You see it there when you are signed in. GitHub does not know it, so its daily check looks at the public pages and at vaults that do not exist. Only you can check what your own vault gets.

## What it protects against

- A stolen disk, database file or backup
- A curious or compromised host that only reads data
- An AI tool seeing more than its token allows
- An agent putting secrets in a conversation by accident, or writing them where git would commit them
- Values that hide in readable text: a variable that is commented out in a `.env` file, an address with a password or a long random word never becomes a note, and AI tools write a `.env` or key file only under its own kind of name
- An agent that was talked into collecting your private files: it cannot save files or scan projects from hidden folders such as `.ssh` or `.aws`, apart from signing keys. A link with a harmless name does not help, because the file behind it is what counts
- A project from somebody else with links to your other files: a scan does not follow links that lead out of the project or its repository. It names the `.env` links it left out
- An agent that was talked into writing where it should not: it can only write `.env` files and key files such as `.jks` or `.p8`, which no program runs. It cannot touch hidden folders such as `.ssh`, start files such as `.zshrc`, or folders in a project that programs start from, such as `.git` and `node_modules`. It never replaces a key file, and replaces a `.env` file only inside the app's folder, and not when that has a key you have not saved. A token that may change items can also change which folder an app has, so give that right only to tools you trust with your projects
- A picture that tells somebody when you look at it: app icons are kept in the vault as data, and an address instead of a picture is thrown away when the vault is opened. An AI tool can only take icons from public websites with https, so it cannot be sent to something inside your network
- A stolen write token planting code on your computer: saved file names cannot lead out of the project, and `vibehangar run` leaves out variables that make programs load other code
- Password guessing over the network, which is slowed down after 5 failures from one address, and after 200 from all the networks of one IPv6 customer together. The owner is told about wrong passwords at the next sign-in
- Somebody who is signed in without you knowing: the Security page lists every browser that is signed in and can sign it out, and the log says which kind of browser signed in or tried to. A page that you leave, close or load again signs itself out and forgets your keys, also when the browser keeps it for the Back button
- Somebody at a computer you left open: it locks itself, a sign-in ends after 12 hours at most, and a new password, a new recovery key or deleting the vault needs the password again
- Text from a repository, a service or an AI tool running as code in the page: the browser is told to refuse all markup and scripts that are not part of the app, and to talk only to your server, the services you can connect and the registries of domains
- An easy master password, which is refused when you choose it
- A master password that somebody else knows, if you turned on the code from your phone
- Values left on the screen, which hide again after 2 minutes
- A program that saves nonsense: every item is opened and checked on its own, and Repair brings back the last version that works
- Mistakes, also by an AI tool: deleted and overwritten items can be restored, and only the owner can empty the trash and the history
- A token that fills the vault until nothing can be saved: what arrives is counted before it is stored, and very old log entries keep fewer details instead of growing without end

## What it does not protect against

- **A server that is taken over and changes the code it serves.** The web app and `cli.mjs` come from it. This is true of every web-based vault. The daily check above notices a change of the public pages and of `cli.mjs`. It does not notice one that is only sent to real vaults or to a single person, and a server that recognizes the check can answer it with the right files. Two things help. Run Vibehangar on a machine you trust, or leave the vault where it is and run only [the page from your own copy of the code](../README.md#your-own-copy-of-the-page). The server then gets encrypted data and never sends the code that sees your password.
- **Malware on your computer**, or an agent with full access to your files and shell. It can read the `.env` files on disk and the token in `~/.vibehangar/config.json`.
- **What was already copied.** Revoking a token stops access at once. If somebody may also have a copy of the database or an old backup, replace the encryption keys in Settings, so the token opens nothing that is saved from then on. Values they have already read have to be replaced at the service they belong to.
- **Everything a hostile server can hold back.** It cannot read or forge records. It could send an older one, and then the web app, `vibehangar` and your AI tools say so, because each browser and computer remembers how new its copy was. That includes a copy from before you changed the encryption keys, and a value that does not belong to the version of the item it came with. A new device has nothing to compare with, and no device can tell that the server hides a change that was made on another one.

## Reporting a problem

Please use [private vulnerability reporting](https://github.com/mariojgt/vibehangar/security/advisories/new) instead of a public issue.
