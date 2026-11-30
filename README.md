# hermes-remote-kit

[English](README.md) | [中文](README.zh-CN.md)

**Put your Hermes Agent in your pocket.** A machine that stays on hosts the agent; your phone talks to it over Tailscale. No public ports, no cloud relay, no third-party chat account in the middle.

![android](https://img.shields.io/badge/android-8.0%2B-green)
![node](https://img.shields.io/badge/node-18%2B-green)
![license](https://img.shields.io/badge/license-MIT-blue)
![build](https://github.com/zyxyzhr/hermes-remote-kit/actions/workflows/build-apk.yml/badge.svg)

<p align="center">
  <img src="docs/images/app-chat.gif" width="300" alt="Typing a message and watching the reply stream in over Tailscale">
</p>

> Not an official Hermes project. It is the smallest working implementation of "Hermes Agent + Android WebView shell + Tailscale", plus a `doctor` command that tells you which leg of the chain is broken.

```
   ┌──────────────┐        Tailscale (WireGuard)        ┌────────────────────┐
   │  Phone app   │ ◄──────────────────────────────────► │  Your always-on    │
   │              │     100.x.y.z:8642  (no public port) │  machine           │
   │  WebView     │                                      │                    │
   │  ├ chat UI   │  ── POST /v1/chat/completions ──►    │  Hermes gateway    │
   │  ├ SSE stream│  ◄── text/event-stream (delta) ──    │  ├ api_server      │
   │  └ backends  │                                      │  ├ agent + tools   │
   └──────────────┘                                      │  └ SSE 10s keepalive│
           ▲                                              └────────────────────┘
           │  adb install                                          ▲
           └──────────── hermes-remote build / install ────────────┘
```

## Why not just Telegram?

Hermes already ships a messaging gateway, and Telegram is the laziest way to reach your agent from a phone. If that works for you, **use it** — it is less work and better maintained than this repo.

This kit exists for the cases where it does not fit:

| | Telegram / WhatsApp gateway | This kit |
|---|---|---|
| Message path | phone → Telegram servers → your machine | phone → tailnet → your machine |
| Third-party account | required | none |
| Works from mainland China | no — Telegram is blocked, WhatsApp is unreliable | yes |
| Auth | your Telegram account | your own API key |
| UI | whatever the IM client renders | edit `android/assets/index.html` |
| Setup | ~2 minutes | ~20 minutes |
| Upkeep | none | you keep rebuilding the APK |

The honest summary: pick Telegram for convenience, pick this when messages must not transit anyone else's servers, when the IM app is unavailable where you live, or when you want the UI to be yours.

## Alternatives

Three other routes reach the same goal with less setup. If one of them fits, take it.

| Approach | Setup | What you give up |
|---|---|---|
| Messaging gateway (Telegram / WhatsApp / Signal) | ~2 min | messages transit a third party; the UI is whatever the IM client renders; unavailable in some regions |
| `tailscale serve` + browser | ~10 min | no background survival, no in-flight recovery after a network switch, browser chrome takes screen space, no real app icon |
| PWA / TWA / Capacitor | 15–30 min | still a web view; brings back Gradle or the Capacitor toolchain; a PWA loses its state on refresh |
| **This repo** | ~20 min + an APK build | Android only, and you maintain the build |

**When the browser wins.** If you check in on your agent a few times a day, stop at
`tailscale serve` and open the gateway UI from your phone. One command, works on iOS,
nothing to sign, nothing to update. For most people that is the right answer — this repo
adds nothing to that use case.

**When this wins.** Four things a browser tab cannot do:

- **In-flight recovery** — switch Wi-Fi to 5G, lock the phone, get killed by the OS, come
  back and the reply that was streaming is still there instead of lost to a refresh.
- **Connection state you control** — SSE drops and partial snapshots are handled
  explicitly (see [pitfalls #1 and #2](docs/pitfalls.md)) instead of "reload the page".
- **Foreground service** — a WebView shell can request a foreground service on
  ColorOS/MIUI-class ROMs; a PWA has no equivalent API.
- **The UI is yours** — no address bar, no browser chrome eating the input row, and the
  chat renderer is one HTML file you can edit.

Two skills in the hub cover the neighbouring paths, and both are worth reading before you
decide: `openclaw-tailscale-remote-access` (ClawHub) sets up the Tailscale Serve route
end to end, and `web-to-apk-research` (ClawHub) lays out the PWA → TWA → Capacitor decision
matrix — where a hand-written WebView shell is filed under "high effort". This repository
exists to argue that last entry down: the shell is three Java files and one HTML file, and
it builds in about ten seconds without Gradle.

## Why no Gradle

Three Java files and one `index.html` do not justify Gradle + AGP + a plugin graph. The build is `javac → jar → d8 → aapt2 → zipalign → apksigner`, six steps in one script, about ten seconds end to end.

The cost is that the script has to detect SDK layout and inject the dex itself (`android/tools/add_dex.py`, because `jar uf` recompresses `resources.arsc` and Android 11+ refuses to install it). Every such trap is written down in [docs/pitfalls.md](docs/pitfalls.md).

## Install as a Hermes skill

If you already run Hermes Agent, let your agent do the setup:

```bash
hermes skills tap add zyxyzhr/hermes-remote-kit
hermes skills install zyxyzhr/hermes-remote-kit/hermes-remote
```

Then just say *"put my Hermes on my phone"*. The skill carries the ordered steps, the
expected output of each one, and the traps from `docs/pitfalls.md` — so the agent
self-corrects instead of improvising.

## Requirements

| Component | Version | Notes |
|---|---|---|
| JDK | **17+** | one JDK only; no separate JDK 8 needed (`javac --release 8`) |
| Android SDK | build-tools 34 + `platforms;android-34` | command-line tools are enough, no Android Studio |
| Python | 3.8+ | used to inject the dex |
| Tailscale | both ends | app on the phone, client on the server |
| Hermes Agent | gateway runnable | `api_server` platform enabled |

## Quick start

**A. Install as a global command** (recommended)

```bash
npm i -g github:zyxyzhr/hermes-remote-kit --install-links
hermes-remote doctor
```

> `--install-links` is not optional. Without it npm links the global package to a
> temporary clone under its cache directory; once that is cleaned up you get an empty
> module and every command dies with `Cannot find module ...\bin\hermes-remote.js`.

**B. Run it once without installing**

```bash
npx --yes github:zyxyzhr/hermes-remote-kit doctor
```

> Pin a version with `...hermes-remote-kit#v0.1.0`.
>
> This package is **not on the npm registry**: publishing now requires a hardware
> security key (WebAuthn cross-platform authenticator — Windows Hello and phone
> biometrics do not count), so it is distributed from GitHub only.
> Commands below use `hermes-remote`; substitute either prefix from A or B.
>
> `build` and `install` must run inside the cloned repo — they need the `android/` project.

### 1. Check the chain

```bash
hermes-remote doctor
```

It walks JDK → Android SDK → adb → Tailscale peers → backend auth. Fix the first red line; everything after it is downstream of that failure.

<p align="center">
  <img src="docs/images/doctor.png" width="600" alt="hermes-remote doctor output">
</p>

### 2. Configure

```bash
hermes-remote init
```

Asks which machine to talk to and writes `android/assets/config.json`. **The key may stay empty** — the app prompts for it on first launch, so no key ends up inside the build artifact.

### 3. Build

```bash
hermes-remote build
```

Output: `android/build/hermes-remote-<version>.apk`.

Without a keystore it tells you how to create one (one `keytool` command, see [Signing](#signing)). To just check that it compiles:

```bash
hermes-remote build --debug   # unsigned, not installable, but proves the toolchain
```

### 4. Install on the phone

```bash
hermes-remote install
```

Wraps `adb install -r`. USB debugging must be on.

### 5. Open the app

First launch shows a settings panel: server address (`http://100.x.y.z:8642`), key, model name. Fill it in and start talking.

## Let an agent do the install

Paste this into any agent that can run commands (Claude Code, Codex, Hermes):

```
Read https://raw.githubusercontent.com/zyxyzhr/hermes-remote-kit/main/INSTALL-WITH-AGENT.md
and set this up for me by following it step by step.
The only things I need to give you are my server's Tailscale IP and the API key.
Show me the output of each step before moving on. If something fails, don't guess —
use the fallback in the document.
```

Every step in `INSTALL-WITH-AGENT.md` carries an expected output and a fallback path, so the agent can correct itself instead of improvising.

## Server side

Enable the `api_server` platform and set one key. Full config in [docs/gateway.md](docs/gateway.md); the minimum:

```yaml
# ~/.hermes/config.yaml, or profiles/<name>/config.yaml
platforms:
  api_server:
    enabled: true
    host: 100.x.y.z        # bind the Tailscale address, never 0.0.0.0
    port: 8642
    api_key: ${API_SERVER_KEY}
```

```bash
export API_SERVER_KEY="$(openssl rand -hex 24)"
curl -s http://100.x.y.z:8642/v1/models -H "Authorization: Bearer $API_SERVER_KEY"
# expect: {"object":"list","data":[{"id":"mobile",...}]}
```

The key in the phone app must match this `api_key`.

## Signing

Generate a keystore before the first real build (**never commit it** — `.gitignore` already blocks it):

```bash
cd android
mkdir -p keystore
keytool -genkeypair -v -keystore keystore/release.keystore -alias hermes \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Hermes Remote, OU=Dev, O=Personal, L=City, S=State, C=CN"

cat > keystore/keystore.properties <<'EOF'
storeFile=release.keystore
storePassword=the-password-you-chose
keyAlias=hermes
keyPassword=the-password-you-chose
EOF
```

Both `build.sh` and `build.bat` pick it up automatically. **Lose the keystore and you can never upgrade-install over the app again** — back it up before changing machines.

### Signed builds in CI (optional)

Without secrets the release only carries an unsigned APK, so downloaders have to run `apksigner` themselves. To publish installable artifacts, add four secrets under Settings → Secrets and variables → Actions:

| Secret | Value |
|---|---|
| `KEYSTORE_BASE64` | `base64 -w0 keystore/release.keystore` (Windows: `certutil -encodehex -f keystore\release.keystore out.txt 4`) |
| `KEYSTORE_PASSWORD` | storePassword |
| `KEYSTORE_ALIAS` | keyAlias |
| `KEY_PASSWORD` | keyPassword |

The workflow switches to a signed build as soon as `KEYSTORE_BASE64` exists and drops `-unsigned` from the artifact name. **That base64 is your private key** — generate and paste it in your own terminal, never through a chat window or a log.

## Commands

| Command | What it does |
|---|---|
| `hermes-remote doctor` | check JDK / SDK / adb / Tailscale / backend auth, in chain order |
| `hermes-remote init` | write the client config (`--base --key --model --name --panel`) |
| `hermes-remote build` | build the APK (`--debug` for unsigned) |
| `hermes-remote install` | install over adb (optional explicit APK path) |

## Known limits

These are real, not roadmap items.

- **Android 8.0+ only** (minSdk 28). There is no iOS shell.
- **No full Markdown rendering.** The WebView handles fenced code blocks, inline code and bold. For syntax highlighting, edit `md()` in `android/assets/index.html`.
- **Image attachments do not render.** The server's non-streaming path rewrites `MEDIA:` into a data URL; the streaming path does not, so the phone shows a local path as text. Known and unsolved.
- **Background survival depends on a foreground service.** ColorOS / MIUI may still kill the process after long backgrounding. In-flight replies are recovered via `resumeJobs`, but keep-alive is not guaranteed.

## Docs

- [docs/architecture.md](docs/architecture.md) — three-tier topology, data flow, why it is cut this way
- [docs/tailscale.md](docs/tailscale.md) — tailnet setup, ACLs, direct vs DERP, what "idle" really means
- [docs/gateway.md](docs/gateway.md) — Hermes `api_server` config, auth, SSE
- [docs/android-shell.md](docs/android-shell.md) — the WebView shell, the SSE bridge, resume logic
- [docs/pitfalls.md](docs/pitfalls.md) — **the traps, the most useful page here**
- [INSTALL-WITH-AGENT.md](INSTALL-WITH-AGENT.md) — step-by-step install written for an agent

## License

MIT
