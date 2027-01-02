# Vibehangar on npm

The program for people's computers is also an npm package, [`vibehangar`](https://www.npmjs.com/package/vibehangar). It has the same `cli.mjs` that the server hands out, a short description and the licenses. The web app and the server are not in it. Use [Docker or Cloudflare](HOSTING.md) for those.

## A new version

There is nothing to do. When a change reaches the `main` branch and all tests pass, GitHub builds the package and publishes it if its version is newer than the one on npm. The version is the one in `package.json`.

```mermaid
flowchart LR
  main["Change on main"] --> tests["All tests"]
  tests --> build["Build the package<br/>may not publish"]
  build --> publish["Publish<br/>runs no code but npm"]
  publish --> npm["npm"]
```

No password or token for npm is kept anywhere. npm trusts the file `ci.yml` of this repository, when it runs in the environment `npm`, which only the `main` branch may use. The steps that install packages and build cannot publish.

To see what would be published: `npm run build:npm && npm pack ./dist/npm --dry-run`.

## The first time

npm can only trust a repository for a package that is already there, so the first version is published by hand. You need an npm account with two-factor authentication, and npm 11.15 or newer. npm shows the email address of that account to everybody, next to the package.

```sh
npm login
npm run build:npm && npm publish ./dist/npm
npm trust github vibehangar --repo mariojgt/vibehangar --file ci.yml --env npm --allow-publish
```

Then:

1. On GitHub, open **Settings**, **Environments**, **npm**. Under **Deployment branches and tags** allow only `main`.
2. On npm, open the package, **Settings**, **Publishing access**, and choose **Require two-factor authentication and disallow tokens**. A stolen token is then worth nothing.
3. Run `npm logout` on your computer.

For your own copy of the project, change the name in `package.json`, and the repository in `scripts/build-npm.ts` and `ci.yml`.

## Check a package

npm keeps a signed note of which commit and which run on GitHub a version comes from, for every version that GitHub published. The page on npm shows it under **Provenance**. To check what you have installed, run `npm audit signatures` in the folder where it is installed.

## Take a version back

Publish a newer one. For a version that nobody should use, add a warning that people see when they install it:

```sh
npm deprecate vibehangar@0.7.140 "Use a newer version"
```
