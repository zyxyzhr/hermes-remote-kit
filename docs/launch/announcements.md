# Launch copy

Ready-to-post drafts. Each one is written for its channel — do not cross-post the same
text everywhere, it reads as spam in all of them.

Before posting anywhere: confirm the repo is public, the release asset downloads, and
`npx --yes github:zyxyzhr/hermes-remote-kit --version` prints `0.1.0`.

---

## Nous Research Discord — `#plugins-skills-and-skins`

Post as a normal message, not an embed dump. One screenshot attached (the phone screen).

> **hermes-remote-kit — a phone client for Hermes, over Tailscale**
>
> I wanted my agent on my phone without routing every message through Telegram, so I built
> an Android WebView shell that talks straight to `api_server` over the tailnet. No public
> ports, no relay, no third-party chat account.
>
> What's in it:
> - Android app (3 Java files + one HTML file), builds with **just JDK 17 + build-tools** —
>   no Gradle, `javac → d8 → aapt2 → zipalign → apksigner` in about 10 seconds
> - `hermes-remote doctor` — walks JDK → SDK → adb → tailnet peers → backend auth in
>   dependency order, so you fix the first red line instead of guessing
> - `docs/pitfalls.md` — the 15 traps I hit, with symptoms (the `jar uf` / `resources.arsc`
>   one cost me an afternoon)
> - Installs as a skill: `hermes skills tap add zyxyzhr/hermes-remote-kit` then
>   `hermes skills install zyxyzhr/hermes-remote-kit/hermes-remote`
>
> Honest limits: Android only, no image attachments in the chat view, and if Telegram
> already works for you it is less work than this — I say so in the README.
>
> https://github.com/zyxyzhr/hermes-remote-kit

If someone asks "why not the messaging gateway" — answer plainly: because messages would
transit Telegram's servers, and because Telegram is blocked in some places. Do not oversell.

---

## r/LocalLLaMA

Title: `I built a phone client for Hermes Agent that talks to it over Tailscale (no cloud relay)`

Body:

> The messaging gateway is great until you don't want every conversation going through a
> third party. This is a small Android shell (WebView + a handful of Java classes) that
> hits `api_server` directly over the tailnet.
>
> The part I think is actually reusable: the build. It's three Java files and one
> `index.html`, so pulling in Gradle + AGP felt absurd. It's now `javac --release 8` →
> `d8` → `aapt2` → `zipalign` → `apksigner`, one script, ~10s, single JDK 17.
> Two things bite you: `jar uf` recompresses `resources.arsc` (Android 11+ then refuses to
> install — there's a small Python dex injector instead), and `build.bat` has to be pure
> ASCII or cmd's GBK parsing eats your quotes.
>
> The other half is `doctor`, which checks JDK → SDK → adb → tailnet → backend auth in that
> order and stops being useful the moment one is red, because everything after it is
> downstream.
>
> Repo + the pitfalls doc: https://github.com/zyxyzhr/hermes-remote-kit
>
> Caveats up front: Android 8+, no iOS, images don't render in the chat view, and if you're
> fine with Telegram you should just use Telegram.

---

## r/selfhosted

Only post in the **New Project Megathread** if the project is under 3 months old; a
standalone post will be removed. Keep it to three lines there.

> **hermes-remote-kit** — Android client for a self-hosted Hermes Agent, talking over
> Tailscale with no public ports or relay. Builds without Gradle, ships a `doctor` that
> diagnoses the whole chain. https://github.com/zyxyzhr/hermes-remote-kit

---

## V2EX / 即刻 / 知乎（中文线）

角度换成「Telegram 用不了怎么办」，不要照搬英文文案。

> **把 Hermes Agent 装进手机，不走 Telegram**
>
> 起因很简单：Agent 跑在常开的机器上，人在外面想用，但 Telegram 在国内用不了，
> WhatsApp 也不稳。于是用 Tailscale 把手机和机器打通，写了个 Android 壳直接连
> `api_server` —— 消息不出自己的网络，没有公网端口。
>
> 几个可能有用的点：
> - 整个 App 就 3 个 Java 文件 + 一个 HTML，编译不用 Gradle，
>   `javac → d8 → aapt2 → zipalign → apksigner` 十秒出包，只装一个 JDK 17
> - `hermes-remote doctor` 按链路顺序体检（JDK → SDK → adb → 组网 → 后端鉴权），
>   哪一环红就修哪一环，不用瞎猜
> - 踩过的 15 个坑写在 `docs/pitfalls.md`，比如 `jar uf` 会压坏 `resources.arsc`
>   导致 Android 11+ 拒装
>
> 局限也说清楚：只有 Android，聊天里图片不显示，后台保活不是 100%。
> 如果你 Telegram 能用，直接用它更省事。
>
> https://github.com/zyxyzhr/hermes-remote-kit

---

## Show HN（后置，等 star 上来再发）

Title: `Show HN: A phone client for a self-hosted AI agent, no cloud relay`

> Hermes Agent runs on a machine you own and already has a messaging gateway. This is the
> other path: an Android shell that speaks to its HTTP endpoint over a Tailscale tailnet, so
> no message touches anyone else's server.
>
> The interesting constraint was keeping the build trivial. Three Java files and one HTML
> page don't justify Gradle, so it's javac → d8 → aapt2 → zipalign → apksigner, ~10s, one
> JDK. That forced two workarounds worth mentioning: `jar uf` recompresses resources.arsc
> and Android 11+ then refuses to install (small Python dex injector instead), and CI on
> Linux had to compile against a different SDK layout than my Windows box.
>
> It also ships a `doctor` that walks the chain in dependency order — toolchain, adb,
> tailnet, backend auth — because "the app doesn't work" is almost always the third thing,
> not the first.
>
> Android only, no iOS shell, images don't render in chat. If Telegram works for you, use it.

---

## Rules of engagement

- Answer questions honestly, including "why does this exist" — the strongest thing this
  project has is that it admits when it is the wrong tool.
- Never post the same body in two subreddits within a day; rewrite the opening.
- Reply to every issue in the first week. An empty issue tracker reads as abandoned.
- Do not ask for stars. Link the pitfalls doc instead — it is the part people share.
