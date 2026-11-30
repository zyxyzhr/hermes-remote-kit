# hermes-remote-kit

[English](README.md) | **中文**

**把 Hermes Agent 装进口袋。** 一台常开的机器跑 Agent，一台手机随时用，中间用 Tailscale 打通 —— 不暴露公网端口，不需要云服务器。

![status](https://img.shields.io/badge/android-8.0%2B-green) ![status](https://img.shields.io/badge/node-18%2B-green) ![license](https://img.shields.io/badge/license-MIT-blue)

<p align="center">
  <img src="docs/images/app-chat.gif" width="300" alt="输入一句话，回复从 Tailscale 那端流式打回来">
</p>

这不是 Hermes 官方项目，是一套把「Hermes Agent + 手机 WebView 壳 + Tailscale」拼起来能跑通的最小实现，附带一个 `doctor` 告诉你整条链路哪一段断了。

```
   ┌──────────────┐        Tailscale (WireGuard)        ┌────────────────────┐
   │   手机 App    │ ◄──────────────────────────────────► │  你的常开机器        │
   │              │     100.x.y.z:8642  (无公网端口)      │                    │
   │  WebView     │                                      │  Hermes gateway    │
   │  ├ 聊天界面   │  ── POST /v1/chat/completions ──►    │  ├ api_server      │
   │  ├ SSE 流     │  ◄── text/event-stream (delta) ──    │  ├ agent + tools    │
   │  └ 多后端切换 │                                      │  └ SSE 10s 心跳     │
   └──────────────┘                                      └────────────────────┘
           ▲                                                      ▲
           │  adb install                                          │
           └──────────── hermes-remote build / install ────────────┘
```

## 为什么不直接用 Telegram？

Hermes 本身自带消息网关，手机上用 Telegram 找 Agent 是最省事的办法。如果这样够用，**就用它** ——
比本项目省事，维护也比本项目好。

这套东西只解决它不适用的场景：

| | Telegram / WhatsApp 网关 | 本项目 |
|---|---|---|
| 消息路径 | 手机 → Telegram 服务器 → 你的机器 | 手机 → tailnet → 你的机器 |
| 是否需要第三方账号 | 需要 | 不需要 |
| 中国大陆可用 | 否（Telegram 被墙，WhatsApp 不稳） | 可以 |
| 鉴权 | 你的 Telegram 账号 | 你自己的 API key |
| 界面 | IM 客户端渲染成什么样就是什么样 | 改 `android/assets/index.html` |
| 上手 | 约 2 分钟 | 约 20 分钟 |
| 维护 | 无 | APK 要你自己重建 |

结论说直白些：图省事就用 Telegram；消息不能过别人的服务器、或者你所在的地方用不了 IM、或者你想自己掌控界面，
再考虑本项目。

## 其他做法

同样的事情还有三条路，配置成本都比这里低。如果够用，就用别的。

| 做法 | 上手成本 | 代价 |
|---|---|---|
| 消息网关（Telegram / WhatsApp / Signal） | 约 2 分钟 | 消息经过第三方服务器；界面由 IM 客户端决定；部分地区不可用 |
| `tailscale serve` + 浏览器 | 约 10 分钟 | 没有后台保活；切网后正在生成的回复丢失；浏览器界面占屏；没有真正的 App 图标 |
| PWA / TWA / Capacitor | 15～30 分钟 | 仍然是 WebView；又把 Gradle 或 Capacitor 工具链带回来；PWA 刷新即丢状态 |
| **本项目** | 约 20 分钟 + 构建 APK | 只有 Android；构建要你自己维护 |

**什么时候用浏览器就够了。** 如果只是每天看几眼，`tailscale serve` 一条命令，手机浏览器打开
gateway 的界面即可。iOS 能用，不用签名，不用更新。对大多数人这是正确答案 —— 本项目不会给你
它本来就没提供的东西。

**什么时候需要这个。** 四件浏览器标签页做不到的事：

- **在途恢复** —— Wi-Fi 切 5G、锁屏、被系统杀掉，回来时正在流式输出的回复还在，而不是刷新没了。
- **自己掌控连接状态** —— SSE 断流、半截快照都是显式处理的（见 [pitfalls 第 1、2 条](docs/pitfalls.zh-CN.md)），而不是「刷新一下试试」。
- **前台服务** —— WebView 壳可以申请系统保活，ColorOS / MIUI 这类 ROM 上比 PWA 有得争。
- **界面是自己的** —— 没有地址栏，没有浏览器界面挤压输入行，聊天渲染就是一个能改的 HTML 文件。

Hub 里有两个相邻路径的 skill 值得先看：`openclaw-tailscale-remote-access`（ClawHub）把
Tailscale Serve 那套从头配到尾；`web-to-apk-research`（ClawHub）给了 PWA → TWA → Capacitor 的
决策矩阵，而「手写 WebView 壳」在其中被归为「高成本」。本项目存在的意义就是把这一项的成本压下去：
壳就是三个 Java 文件加一个 HTML，不用 Gradle，十秒出包。

## 为什么不用 Gradle

一个 3 个 Java 文件、一个 `index.html` 的 WebView 壳，不值得为它拉起 Gradle + AGP + 一堆插件。这里直接用 `javac → jar → d8 → aapt2 → zipalign → apksigner`，一条脚本 6 步出包，全程 10 秒。

代价是脚本要自己处理 SDK 布局探测和 dex 塞入（`tools/add_dex.py`，因为 `jar uf` 会把 `resources.arsc` 压坏，Android 11+ 直接拒装）。这些坑都写进 `docs/pitfalls.zh-CN.md` 了。

## 装成一个 Hermes skill

如果你已经在用 Hermes Agent，让 Agent 自己干这活：

```bash
hermes skills tap add zyxyzhr/hermes-remote-kit
hermes skills install zyxyzhr/hermes-remote-kit/hermes-remote
```

然后直接说「帮我把 Hermes 装到手机上」。这个 skill 里带了按顺序的步骤、每一步的预期输出，
以及 `docs/pitfalls.zh-CN.md` 里的坑 —— Agent 能自己纠错，而不是瞎猜。

## 你需要什么

| 组件 | 要求 | 说明 |
|---|---|---|
| JDK | **17+** | 只用一个，不需要额外装 JDK 8 |
| Android SDK | build-tools 34 + platforms;android-34 | 只要命令行工具，不用 Android Studio |
| Python | 3.8+ | 塞 dex 用，系统自带即可 |
| Tailscale | 两端都装 | 手机端装 App，服务器端装客户端 |
| Hermes Agent | 能跑 gateway | 需要 `api_server` 平台启用 |

## 快速开始

**A. 装成全局命令**（推荐 —— 装一次，任何目录都能用）

```bash
npm i -g github:zyxyzhr/hermes-remote-kit --install-links
hermes-remote doctor
```

> `--install-links` 不能省。不加的话 npm 会把包造成指向 cache 临时目录的符号链接，
> clone 目录一清理就变成空包，之后每条命令都报 `Cannot find module ...in\hermes-remote.js`。

**B. 免安装，临时跑一次**

```bash
npx --yes github:zyxyzhr/hermes-remote-kit doctor
```

> 想锁版本：`npx --yes github:zyxyzhr/hermes-remote-kit#v0.1.0 doctor`
>
> 这个包没发到 npm registry —— npm 现在要求发布者持有**硬件安全密钥**
> （WebAuthn cross-platform authenticator，Windows Hello 和手机指纹都不算），
> 所以只从 GitHub 分发。下面的命令用 `hermes-remote` 代指，A/B 任选一种前缀即可。
>
> `build` 和 `install` 要在 clone 下来的仓库目录里跑（它们要找 `android/` 工程）。

### 1. 体检

```bash
hermes-remote doctor
```

会逐项检查 JDK / Android SDK / adb / Tailscale 节点 / 后端鉴权，红的先修，后面的必然是它引起的。

<p align="center">
  <img src="docs/images/doctor.png" width="600" alt="hermes-remote doctor 输出">
</p>

### 2. 配置

```bash
hermes-remote init
```

问你要连哪台机器，写成 `android/assets/config.json`。**key 可以留空** —— App 首次启动会弹设置面板让你填，这样 key 不会躺在构建产物里。

### 3. 出包

```bash
hermes-remote build
```

产物在 `android/build/hermes-remote-<version>.apk`。

没配签名会提示你生成 keystore（一条 `keytool` 命令，见下方「签名」）。只想先试：

```bash
hermes-remote build --debug   # 出未签名包，装不上但能验证编译
```

### 4. 装到手机

```bash
hermes-remote install
```

`adb install -r` 推过去。手机要开 USB 调试。

### 5. 打开 App

第一次打开会弹设置面板：填服务器地址（`http://100.x.y.z:8642`）、key、模型名。填完就能聊。

## 让 Agent 帮你装

把这段贴给会执行命令的 Agent（Claude Code / Codex / Hermes 都可以）：

```
读 https://raw.githubusercontent.com/zyxyzhr/hermes-remote-kit/main/INSTALL-WITH-AGENT.md
按里面的步骤帮我把这套东西装起来。
需要我提供的信息只有：服务器 Tailscale IP、API key。
每一步跑完把输出给我看一眼再继续，失败了不要猜，按文档里的回退步骤走。
```

`INSTALL-WITH-AGENT.md` 里每一步都带预期输出和失败回退，Agent 可以自己纠错。

## 服务器端要做什么

只需要启用 `api_server` 平台并设一个 key。完整配置见 `docs/gateway.md`，最小版本：

```yaml
# ~/.hermes/config.yaml 或 profiles/<name>/config.yaml
platforms:
  api_server:
    enabled: true
    host: 100.x.y.z        # 绑 Tailscale IP，不要绑 0.0.0.0
    port: 8642
    api_key: ${API_SERVER_KEY}
```

```bash
export API_SERVER_KEY="$(openssl rand -hex 24)"
curl -s http://100.x.y.z:8642/v1/models -H "Authorization: Bearer $API_SERVER_KEY"
# 期望：{"object":"list","data":[{"id":"mobile",...}]}
```

手机端 App 的 key 必须和这个 `api_key` 一致。

## 签名

首次出正式包前生成一套（**不要提交到仓库**，`.gitignore` 已经挡了）：

```bash
cd android
mkdir -p keystore
keytool -genkeypair -v -keystore keystore/release.keystore -alias hermes \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Hermes Remote, OU=Dev, O=Personal, L=City, S=State, C=CN"

cat > keystore/keystore.properties <<'EOF'
storeFile=release.keystore
storePassword=你自己设的密码
keyAlias=hermes
keyPassword=你自己设的密码
EOF
```

之后 `build.sh` / `build.bat` 自动读取。**keystore 丢了就再也无法覆盖安装**，换机前务必备份。

### 让 CI 出已签名包（可选）

不配 secrets 时，Release 里只有未签名包，别人得自己 `apksigner sign` 才能装。想让下载即装，在仓库 Settings → Secrets and variables → Actions 里加四个：

| Secret | 值 |
|---|---|
| `KEYSTORE_BASE64` | `base64 -w0 keystore/release.keystore` 的输出（Windows：`certutil -encodehex -f keystore\release.keystore out.txt 4`） |
| `KEYSTORE_PASSWORD` | storePassword |
| `KEYSTORE_ALIAS` | keyAlias |
| `KEY_PASSWORD` | keyPassword |

workflow 检测到 `KEYSTORE_BASE64` 就切到签名构建，产物名自动去掉 `-unsigned`。**base64 里就是私钥，只在自己的终端里生成和粘贴，不要经过任何聊天/日志。**

## 命令一览

| 命令 | 作用 |
|---|---|
| `hermes-remote doctor` | 体检：JDK / SDK / adb / Tailscale / 后端鉴权 |
| `hermes-remote init` | 交互式生成配置（支持 `--base --key --model --name --panel`） |
| `hermes-remote build` | 构建 APK（`--debug` 出未签名包） |
| `hermes-remote install` | adb 安装（可指定 apk 路径） |

## 已知边界

- **只支持 Android 8.0+**（minSdk 28）。iOS 没有对应的壳，别问。
- **WebView 壳不做 Markdown 全量渲染**：只处理代码块、行内 code、粗体。要加语法高亮得自己改 `assets/index.html` 里的 `md()`。
- **图片附件不显示**：服务端的非流式路径会把 `MEDIA:` 换成 data URL，但流式路径不会，所以手机端看到的是本地路径文本。这是一个已知的坑，没有解决。
- **后台保活靠前台服务**：ColorOS / MIUI 这类系统仍可能在长时间后台后杀进程，App 里做了在途回复恢复（`resumeJobs`），但保活不是 100%。

## 文档

- [docs/architecture.md](docs/architecture.md) —— 三端拓扑、数据流、为什么这么切
- [docs/tailscale.md](docs/tailscale.md) —— 组网、ACL、direct vs derp、idle 到底什么意思
- [docs/gateway.md](docs/gateway.md) —— Hermes api_server 配置、鉴权、SSE
- [docs/android-shell.md](docs/android-shell.md) —— WebView 壳、SSE 桥、在途恢复
- [docs/pitfalls.zh-CN.md](docs/pitfalls.zh-CN.md) —— **踩过的坑，最值得看的一篇**
- [INSTALL-WITH-AGENT.md](INSTALL-WITH-AGENT.md) —— 给 Agent 的一键安装说明

## License

MIT
