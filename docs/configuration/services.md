---
description: Serve your projects on real host names over HTTPS through the load balancer of the devtool.
---

# Services

A service gives a project a real address, such as `https://web.example.dev`, instead of
`http://localhost:5173`. The load balancer of the devtool receives the request, finds the service whose
host matches, and forwards it to your dev server.

Real host names make cookies, OAuth redirects and CORS behave like in production, and every developer of
the team uses the same addresses.

## A first service

```yaml [config.yml]
projects:
  web:
    commands:
      dev: { name: Vite, args: [ pnpm, dev ] }
    services:
      web: { host: web.example.dev, target: 5173, tls: true }
```

Requests for `web.example.dev` now go to port 5173 of this machine. `tls: true` tells Vite the request
came over HTTPS (with the `x-forwarded-proto`, `x-forwarded-port` and `x-forwarded-ssl` headers), even
though the devtool talks to it in plain HTTP.

The name must lead to this machine: use the [local DNS](/configuration/network#the-local-dns), your own
DNS records, or `/etc/hosts`. For HTTPS, the load balancer needs a
[certificate](/configuration/certificates) for the domain.

## Where requests go: `target`

| `target` | Requests go to |
| --- | --- |
| `5173` | port 5173 of this machine |
| `192.168.1.20:8080` or `[::1]:8080` | that host and port, in plain HTTP |
| `https://192.168.1.20:8443/base` | that URL, in HTTPS, under `/base` |
| a list of the above | each target in turn |

```yaml [config.yml]
projects:
  api:
    services:
      api:
        hosts: [ api.example.dev, api.acme.example.dev ]
        target: [ 3000, 3001 ]
```

`hosts` lists several names for one service; with both, `hosts` wins over `host`. A list of targets
shares the requests between them in turn, handy to run two instances of a server.

A target or a host may name the [ports](/configuration/projects#ports) of the project, and a host the
worktree it runs in, so each is written once and every [worktree](/configuration/worktrees) gets its own:

```yaml [config.yml]
projects:
  api:
    ports: { http: 3000 }
    services:
      api: { host: "api%{ADT:WORKTREE:-}.example.dev", target: "%{ADT:PORT:http}" }
```

Other projects reach the service with `%{ADT:HOST:api}` or `%{ADT:URL:api}`: see
[Variables](/configuration/overview#variables).

## Several services on one host

`path`, `pathNot` and `prefix` split one host between several services.

```yaml [config.yml]
projects:
  web:
    services:
      web: { host: app.example.dev, target: 5173, pathNot: /api }
  api:
    services:
      api: { host: app.example.dev, target: 3000, path: /api, prefix: /api }
```

- `path` keeps the requests whose path starts with it. When several services match, the **longest**
  `path` wins.
- `pathNot` leaves out the requests whose path starts with it.
- `prefix` is removed from the path before forwarding: `/api/users` reaches the API as `/users`.

`preserveHost: true` forwards the original `Host` header (`app.example.dev`) instead of the host of the
target. Some frameworks need it to build absolute URLs.

## Add headers and cookies: `headers`, `cookies`

A service can add headers and cookies to every request it forwards, WebSocket upgrades included. Use it to
open a console already signed in with an API key, or to give a local app the cookie of a test account.

```yaml [config.yml]
projects:
  portainer:
    services:
      portainer:
        host: portainer.example.dev
        target: 9000
        headers: { X-API-Key: "{{ file://~/.config/portainer/api-key }}" }
        cookies: { locale: en }
```

- `headers` sets each header on the request, over the one the browser sent and over the `X-Forwarded-*`
  headers of the load balancer. Names are matched without case.
- `cookies` is merged into the `Cookie` header: the cookies of the browser are kept, a name given here
  only replaces the value of that name, and the others are added after them.
- Values may hold [value blocks](/configuration/automation#value-blocks-read-secrets-at-the-last-moment),
  read from the folder of the project with `opAccount` for `op://`. The first request reaching the
  service reads them, the requests arriving meanwhile waiting for that same read, and the next requests
  reuse the values until the configuration is applied again or you sign in or out. Applying the
  configuration never waits for them. They stay on the server and never reach the interface nor the
  agents.
- A value holding an `auth://` block is read again on every request, so an expired token or a sign-out is
  seen at once. Every block of such a value is read again too: mixing `auth://` with `op://` or `$(…)` in
  one value runs them on every request; give them values of their own.
- A value that cannot be read, or that holds a line break (or, for a cookie, a `;`, a comma or a space)
  once read, is left out with a warning; the other headers and cookies of the service are still sent. A
  value that cannot be read is read again by the first request 30 seconds later, the requests in between
  going without it, so a failing `op://` or command does not run on every request.
- The load balancer started without the devtool server (the `dev:lb` script of the devtool repository)
  reads no value block: it sends the values written as they are and leaves out those holding a block.
- The browser itself receives nothing: these headers and cookies only travel from the load balancer to
  the target.
- They never travel unencrypted to another machine: a service whose `target` lists an `http://` URL or a
  `<host>:<port>` on a host other than `localhost`, an IPv4 loopback address (`127.0.0.0/8`) or `[::1]`
  sends none of them, with a warning. Any other host is taken as another machine, even one that
  leads back to this one (`localhost.`, `api.localhost`, `[::ffff:127.0.0.1]`). Reach such a target in
  `https://`. A port alone, as in `target: 9000`, is on this machine and keeps them.

Some headers cannot be set, as the load balancer writes them: `Host`, `Connection`, `Keep-Alive`,
`Proxy-*`, `TE`, `Trailer`, `Transfer-Encoding`, `Upgrade` and `Content-Length`. `Cookie` is written with
`cookies`.

## Who may connect: `access`

A service answers this machine only (`access: local`, the default). With `access: network`, other
devices of your network reach it too, such as a phone testing your site. See
[Network and DNS](/configuration/network).

::: warning `headers` and `cookies` with `access: network`
The headers and cookies of a service are sent for every client reaching it. With `access: network`,
anyone on your network uses the identity they carry, such as the API key of a console: keep such a
service `local`.
:::

## Open a service from the sidebar

A project can show a button that opens one of its hosts in a new tab, with the
[shortcut](/configuration/projects) `service:<slug>[:<index>]`. The index picks a host of `hosts`, `0` by
default. The button shows a globe, or the icon of `meta.icon`.

```yaml [config.yml]
projects:
  api:
    services:
      api: { hosts: [ api.example.dev, docs.api.example.dev ], target: 3000, meta: { icon: lucide:server } }
    icons: [ "service:api", "service:api:1" ]
```

The interface opens each host over HTTPS once a certificate is declared, plain HTTP otherwise, on the
port of the load balancer, or on [`adt.ports.public`](/configuration/devtool) when browsers reach it
through `devtool proxy`. The port is left out when it is the default of the scheme: `443` for HTTPS,
`80` for HTTP.

## The load balancer

- It listens on [`adt.ports.loadBalancer`](/configuration/devtool) (6731 by default) on every network
  interface. Who may reach each host is decided per host, by `access`.
- Once at least one [certificate](/configuration/certificates) is declared, it serves HTTPS with HTTP/2,
  HTTP/1.1 for older clients, and WebSockets. Without certificate, it serves plain HTTP.
- It runs in a thread of its own: the work of the devtool, such as reading repositories or terminals,
  never holds back the requests it forwards, but for those of a service adding
  [headers or cookies](#add-headers-and-cookies-headers-cookies), whose values the devtool reads.
- Host names are matched exactly, in lower case.
- `devtool proxy` listens on port 443 of `127.0.0.1` and forwards to the load balancer, so
  `https://web.example.dev` works without a port on this machine. See the [CLI](/reference/cli).

::: tip The interface of the devtool itself
With [`adt.host`](/configuration/devtool), the load balancer also serves the interface of the devtool on
that host, following `adt.access`.
:::

::: warning `ports`, `urls` and `url` are gone
Older configurations used `ports`, `urls` or `url` in a service. The devtool ignores them with the
warning `is replaced by target: <port> | <host>:<port> | <URL>, or a list of them`. Write `target`
instead.
:::

## Reference

### `projects.<project>.services.<slug>`

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `host` | string or list | | Host name served. |
| `hosts` | list | | Host names served; wins over `host`. |
| `target` | port, `host:port`, URL, or a list | required | Where requests go; a list is used in turn. |
| `tls` | boolean | `false` | Tell the target the request came over HTTPS. |
| `path` | string | | Only paths starting with it; the longest wins. |
| `pathNot` | string | | Leave out paths starting with it. |
| `prefix` | string | | Removed from the path before forwarding. |
| `preserveHost` | boolean | `false` | Forward the original `Host` header. |
| `headers` | map of texts | | Headers set on every request forwarded, value blocks read by the server. |
| `cookies` | map of texts | | Cookies merged into the `Cookie` header of every request forwarded. |
| `opAccount` | string | | 1Password account of the `op://` blocks of `headers` and `cookies`. |
| `access` | `local` or `network` | `local` | Who may connect. |
| `meta.icon` | Iconify name | `lucide:globe` | Icon of the service in the interface; a bare name gets the `lucide:` prefix. |

A target URL in `https://` is reached in HTTPS and implies `tls`.

### Warnings

- `host: must be a host name or a list of host names`.
- `target: <value> is not a port, <host>:<port> or http(s) URL`.
- `tls: is not a boolean`, `preserveHost: is not a boolean`: the service is dropped.
- `access: must be local or network, local is used`.
- `is replaced by target: ...`: a legacy `ports`, `urls` or `url` key.

These leave out one header or cookie, the service being kept. None of them quotes the value.

:::: v-pre

- `headers: must be a map of header names to texts`, `cookies: must be a map of cookie names to texts`.
- `headers.<name>: is not a valid header name`, `cookies.<name>: is not a valid cookie name`.
- `headers.<name>: cannot be set, the load balancer writes it`.
- `headers.Cookie: must be given with cookies: { <name>: <value> }`.
- `<name>: must be a text`.
- `<name>: holds a character a header cannot carry, such as a line break` (same for a cookie).
- `cookies.<name>: holds a ;, a comma or a space, which a cookie cannot carry`.
- `<name>: holds an unknown value block, expected {{ op://… }}, {{ file://… }}, {{ $(…) }} or {{ auth://… }}`.
- `<name>: is left out, once read it holds ...`: the value read breaks one of the rules above.
- `<name>: cannot be read, the header is left out` (or `the cookie`): the server log tells why, such as the exit
  code of a command, without its output.
- `<name>: is left out, the load balancer running on its own reads no value block`.
- `headers.<name>: names the same header as <other name>, it is left out`: header names are matched without
  case, the first one is kept.

::::

- `opAccount: is not a string`: every header and cookie of the service is left out, so that no `op://` block is
  read from another account than the one meant.
- `its headers and cookies are left out: <host> is reached in plain HTTP on another machine, use an https://
  target`: every header and cookie of the service is left out, the service being kept.
