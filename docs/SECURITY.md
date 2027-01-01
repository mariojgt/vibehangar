# Security

## What the server can see

| Stored encrypted | Stored readable |
|---|---|
| App, service and domain names, costs, notes, links, tasks | Number of records, their size and when they changed |
| Variable names and values | Token names, access levels and last use |
| File names and contents | Activity log: which token touched which record id |
| The vault keys | Password settings (Argon2id cost and salt) |

Someone who steals the database or a backup has to guess your master password, and each guess costs 64 MB of memory and three Argon2id passes.

## Keys

```mermaid
flowchart TD
  pw["Master password"] -->|Argon2id| pk["Stretched key"]
  pk -->|HKDF| pa["Sign-in value<br/>sent to the server, stored hashed"]
  pk -->|HKDF| pw2["Wrapping key<br/>never leaves the client"]
  rk["Recovery key<br/>160 random bits"] -->|HKDF| rw["Wrapping key"]
  tk["AI token<br/>256 random bits"] -->|HKDF| tw["Wrapping key"]
  pw2 --> mk["Metadata key"] & sk["Secret key"]
  rw --> mk & sk
  tw --> mk
  tw -.->|only with secrets access| sk
```

- Two random 256-bit keys encrypt everything with AES-256-GCM and a fresh nonce each time.
- The record id and slot are part of the authentication, so the server cannot swap one value for another record's value.
- The password, recovery key and each token hold their own wrapped copy of the keys. Changing the password does not re-encrypt anything.
- A token without secrets access gets no copy of the secret key. That limit is enforced by encryption as well as by a server check.
- The client refuses password settings below a safe minimum, so a hostile server cannot ask for an easy-to-guess sign-in value.

## What it protects against

- A stolen disk, database file or backup
- A curious or compromised host that only reads data
- An AI tool seeing more than its token allows
- An agent putting secrets in a conversation by accident, or writing them where git would commit them
- Password guessing over the network, which is slowed down after 5 failures
- Mistakes: deleted and overwritten items can be restored

## What it does not protect against

- **A server that is taken over and changes the code it serves.** The web app and `cli.mjs` come from it. This is true of every web-based vault. Run it on a machine you trust.
- **Malware on your computer**, or an agent with full access to your files and shell. It can read the `.env` files on disk and the token in `~/.app-tracker/config.json`.
- **A revoked token that already copied data.** Revoking stops access at once, but the vault keys stay the same. If a token was stolen together with a copy of the database, replace the secrets themselves.
- **Old versions brought back by a hostile server.** It cannot read or forge records, but it could serve an older one.

## Reporting a problem

Please use [private vulnerability reporting](https://github.com/mariojgt/app-tracker/security/advisories/new) instead of a public issue.
