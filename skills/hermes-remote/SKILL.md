---
name: hermes-remote
description: Phone client for Hermes Agent over Tailscale.
version: 0.1.0
author: zyxyzhr
license: MIT
platforms: [windows, linux, macos]
metadata:
  hermes:
    tags: [android, tailscale, mobile, client, apk, remote]
---

# Hermes Remote — phone client for a Hermes Agent

Give the user's phone a native chat client that talks to their Hermes Agent directly over
Tailscale: no public ports, no cloud relay, no third-party chat account.

The whole system lives at https://github.com/zyxyzhr/hermes-remote-kit
(`android/` = WebView shell, `packages/cli/` = the `hermes-remote` CLI).
**Read the repo docs before improvising** — `docs/pitfalls.md` exists because these
steps fail in non-obvious ways.

## When to use

- User wants their Hermes Agent reachable from a phone as an app, not via Telegram/WhatsApp.
- User's network blocks the usual IM clients, or messages must not transit a third party.
- User already has (or will install) Tailscale on both the server and the phone.

Not for: iOS (no shell exists), or users who are happy with the messaging gateway — tell
them plainly that Telegram is less work and better maintained.

## What you need from the user

1. The server's **Tailscale IP** (`tailscale ip -4`, usually `100.x.y.z`).
2. The **API key** for the `api_server` platform — ask them to set it; never invent one.
3. The phone connected over USB with developer options + USB debugging on (for `install`).

Do not ask for a keystore password in chat. The user runs `keytool` themselves.

## Steps

### 0. Check the machine

```bash
node --version && javac -version && python --version
```

Need Node ≥ 18, JDK ≥ 17 (one JDK is enough — the build passes `--release 8`), Python ≥ 3.8.
Android SDK build-tools 34 + `platforms;android-34` must exist; `ANDROID_HOME` should point at it.

### 1. Install the CLI

```bash
npm i -g github:zyxyzhr/hermes-remote-kit --install-links
hermes-remote --version
```

**Expected:** `0.1.0`.

`--install-links` is mandatory. Without it npm links the global package to a cache
temp clone, the clone gets deleted, and every command dies with
`Cannot find module ...\bin\hermes-remote.js` — while `npm ls -g` still claims success.

The package is not on the npm registry (publishing needs a hardware security key).
Fallback if global install is blocked: `npx --yes github:zyxyzhr/hermes-remote-kit <cmd>`.

### 2. Diagnose the chain

```bash
hermes-remote doctor
```

Walks toolchain → adb → Tailscale → backend auth in dependency order. **Fix the first
red line only** — everything below it is downstream.

### 3. Enable the server side

Enable the `api_server` platform in the active Hermes profile config. Ask Hermes where that
file is (`hermes config path`) — do not assume; profiles change it per profile.

```yaml
platforms:
  api_server:
    enabled: true
    host: 100.x.y.z      # the Tailscale address — never 0.0.0.0
    port: 8642
    api_key: <the key the user generated>
```

Restart the gateway, then confirm the listener:

```bash
hermes-remote doctor
```

Its `后端` section probes the endpoint with the key and reports `鉴权通过`. If the section
stays warn, the usual causes are: the gateway did not restart, the key in the client config
differs from the one in the server config, or the listener is bound to `127.0.0.1` — which
the phone can never reach. Confirm which by asking the user to hit the models endpoint from
the server itself with the key in the `Authorization` header; a 401 means a key mismatch,
a timeout means the bind address.

### 4. Configure the client

`build` and `install` must run inside a checkout of this project (they need the `android/`
project next to the CLI). Get the repo however the user prefers — the Code button on
https://github.com/zyxyzhr/hermes-remote-kit, a ZIP download, or a git checkout of that URL.

```bash
cd hermes-remote-kit
hermes-remote init --base http://100.x.y.z:8642 --model mobile
```

Leave the key out — the app prompts for it on first launch, so it never lands in the artifact.
`build` and `install` must run from inside that clone (they need the `android/` project).

### 5. Build

```bash
hermes-remote build
```

**Expected:** `OK android/build/hermes-remote-0.1.0.apk (<size> bytes)` plus a certificate
fingerprint. Without a keystore it prints the `keytool` command to create one; the user
runs that themselves. `--debug` produces an unsigned APK (compiles, not installable).

### 6. Install and hand over

```bash
hermes-remote install
```

Then the user opens the app, fills in address + key + model, and sends a message.

## Verification (do not skip)

- `hermes-remote --version` prints `0.1.0`.
- `hermes-remote doctor` reports the backend as authenticated; the same endpoint answers 401
  without the key, which proves auth is actually on.
- `aapt2 dump badging <apk>` shows `package: name='dev.hermes.remote'` and the expected version.
- An actual reply arrives on the phone. "APK built" is not proof the chain works.

## Traps that have bitten before

- **Never `exec`/shell out with the base64 keystore** or any key material; it must go straight
  from the user's terminal into GitHub secrets.
- `jar uf` corrupts `resources.arsc` → Android 11+ refuses to install. The build uses
  `android/tools/add_dex.py`; do not "simplify" it back to `jar uf`.
- `build.bat` must stay pure ASCII — cmd parses it as GBK and Chinese comments destroy quoting.
- Passing MSYS paths (`/c/...`) to native `javac`/`aapt2` silently produces nothing; use `C:/...`.
- The old package id was `com.gdgd.hermes.mobile`; the new app installs **alongside** it and
  does not migrate history. Say so instead of letting the user think data vanished.

## Reference

- `INSTALL-WITH-AGENT.md` in the repo — same flow with per-step expected output and fallbacks.
- `docs/pitfalls.md` — 15 traps with symptoms and fixes. Read it before debugging anything.
