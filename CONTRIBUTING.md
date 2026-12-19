# Contributing

Thanks for taking the time to improve the devtool. Bug reports, ideas, documentation fixes and pull
requests are all welcome.

## Report a bug or suggest an idea

Open an [issue](https://github.com/AppSys-SAS/devtool/issues) with what you expected, what happened,
and the smallest configuration that shows it. Remove secrets and internal host names from what you paste.
For a security problem, follow the [security policy](https://github.com/AppSys-SAS/devtool/blob/main/SECURITY.md) instead.

## Set up the repository

Building from source requires Node.js 24 (see `.node-version`), pnpm through Corepack, stable Rust (from
[rustup](https://rustup.rs)), CMake (`brew install cmake` on macOS, the `cmake` package on Linux) and a C/C++
toolchain (the Xcode command line tools on macOS, `build-essential` on Debian and Ubuntu).
The load balancer is a Rust addon in `apps/server/native`: `pnpm build` compiles it for this machine, the first time
in a few minutes, then only what changed.
Run `pnpm --filter @appsys-sas/devtool-server native` after changing Rust code and restart the load balancer.
The published CLI ships the addon prebuilt for macOS and Linux (glibc), on arm64 and x64, so installing it needs none
of these tools; the release workflow builds the four of them before publishing.

```bash
corepack enable
pnpm install
pnpm build
```

The repository is a pnpm workspace:

| Folder | Content |
|---|---|
| `apps/cli` | the `devtool` command, the only package published (`@appsys-sas/devtool`): it bundles the other packages and ships the interface, the agent skills and the schema |
| `apps/server` | the API and WebSocket server, command streams and load balancer, its Rust addon in `native` |
| `apps/proxy` | the TCP proxy forwarding port 443 to the load balancer |
| `apps/ui` | the web interface (Vue, Vite, Tailwind, shadcn-vue) |
| `packages/config` | loading and merging of the YAML configuration, and its JSON schema |
| `packages/auth` | sign-in with the identity provider (OpenID Connect) |
| `packages/environment` | the development environment and its backends (CDN, S3, SFTP, git, scripts) |
| `packages/certs` | certificate renewal |
| `packages/git` | repositories, pull requests and issues of GitHub and GitLab |
| `packages/mcp` | the MCP server for coding agents |
| `packages/shared` | types and helpers shared by the apps |
| `packages/skills` | agent skills teaching coding agents to use the devtool, in its `skills` folder |
| `docs` | this documentation site (VitePress) |
| `e2e` | end-to-end tests (Playwright) |

## Run it while you work

```bash
pnpm dev          # server and interface with hot reload
pnpm dev:ui       # interface only
pnpm dev:server   # server only
pnpm dev:cli      # any CLI command, for instance: pnpm dev:cli env pull
pnpm docs:dev     # documentation site
```

## Check your change

The packages resolve each other through their built `lib/`, so build before checking:

```bash
pnpm build
pnpm typecheck   # tsc 7; the TypeScript 6 API stays installed for ESLint
pnpm lint        # ESLint with the style rules, `pnpm lint --fix` applies them
pnpm test        # Vitest unit tests, and every configuration example of the docs against the schema
pnpm test:e2e    # Playwright end-to-end tests
pnpm docs:build  # documentation site, fails on dead links
```

The end-to-end tests start a devtool on ports 16730 and 16731 with the configuration of
`e2e/fixtures`, copied to a temporary folder (`$E2E_FOLDER`, `devtool-e2e` in the system temporary
folder by default). They need Chromium once: `pnpm exec playwright install chromium`. They run the
built bundle (`apps/cli/dist/lib/index.js`), or the `index.js` named by `$E2E_DEVTOOL`: the CI points
it to the package packed and installed as a user would.

## Configuration changes

A new or changed configuration key touches three places, kept in step by the tests:

1. the code reading it (`apps/server/src/configure.ts` for most keys);
2. the JSON schema, `packages/config/schema/config.schema.json`;
3. its page in `docs/configuration/`, with an example: every YAML example of the docs is validated against
   the schema by `pnpm test`.

## Commits and pull requests

Commits follow [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`,
`chore:` and so on. release-please turns them into the changelog and the version of the next release.
Pull requests are squashed with their title as the commit message, so give the pull request a
Conventional Commits title.

By contributing, you agree that your contribution is licensed under the
[Apache License 2.0](https://github.com/AppSys-SAS/devtool/blob/main/LICENSE).
