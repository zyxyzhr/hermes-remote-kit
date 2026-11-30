# 给 Agent 的安装说明

> 这份文件是给**会执行命令的 Agent**（Claude Code / Codex / Hermes / Cursor Agent）读的。
> 如果你是人类，直接看 [README](README.md)，不需要这份。

## 你的任务

在一台**运行 Hermes Agent 的常开机器**上，把 `hermes-remote-kit` 部署好，产出一个能装到 Android 手机的 APK，并验证手机能连上。

## 开工前只问用户两件事

1. **这台机器（服务器）的 Tailscale IP** —— 跑 `tailscale ip -4` 能拿到，自己查，查不到再问。
2. **API key** —— 如果用户已经有 `API_SERVER_KEY` 就直接用；没有就自己生成一个并**告诉用户存哪里**（见第 3 步）。

除此之外不要问。不要问「要不要继续」，每一步跑完汇报一行结果就行。

## 安全红线（违反即失败）

- **绝不**把 API key 写进任何会被提交的文件（`.env` 除外，且 `.gitignore` 必须已覆盖）。
- **绝不**在日志里 echo 完整 key。需要展示时用 `head -c 6` 或打码。
- **绝不**把 HTTP 端口暴露到公网。`api_server` 必须绑 Tailscale IP（`100.x.y.z`），不是 `0.0.0.0`。
- **绝不**删除用户的 `~/.hermes/` 下任何东西。需要改配置先备份成 `config.yaml.bak-<日期>`。

## 步骤

### 0. 环境体检

```bash
node -v && java -version 2>&1 | head -1 && python3 -V
```

**预期**：node ≥ 18、java 17+、python 3.8+。

**失败回退**：
- 没有 node → 装 LTS（Windows 用 winget `OpenJS.NodeJS.LTS`，macOS `brew install node`，Linux 用 nodesource）
- java < 17 → 装 Temurin 17，设 `JAVA_HOME`
- 没有 python3 → `apt install python3` / `brew install python`

### 1. 拿代码

```bash
git clone https://github.com/zyxyzhr/hermes-remote-kit.git
cd hermes-remote-kit
```

**预期**：目录里有 `android/`、`packages/cli/`、`docs/`。

### 2. 确认 Android SDK

```bash
echo "ANDROID_HOME=$ANDROID_HOME"
ls "$ANDROID_HOME/build-tools" 2>/dev/null | tail -3
ls "$ANDROID_HOME/platforms" 2>/dev/null | tail -3
```

**预期**：有 `build-tools/34.x.x` 和 `platforms/android-34`。

**失败回退**（没有 SDK 就装命令行工具，不要装 Android Studio）：

```bash
# Linux / macOS
mkdir -p ~/android-sdk/cmdline-tools && cd ~/android-sdk/cmdline-tools
curl -sO https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q commandlinetools-linux-*.zip && mv cmdline-tools latest 2>/dev/null || true
export ANDROID_HOME=~/android-sdk
yes | ~/android-sdk/cmdline-tools/latest/bin/sdkmanager --licenses > /dev/null
~/android-sdk/cmdline-tools/latest/bin/sdkmanager "platforms;android-34" "build-tools;34.0.0" "platform-tools"
```

Windows 用户如果已有 SDK，只需 `setx ANDROID_HOME "C:\Users\<你>\AppData\Local\Android\Sdk"`。

### 3. 配服务器端 api_server

先看有没有现成的 key：

```bash
grep -rn "api_key\|API_SERVER_KEY" ~/.hermes/config.yaml ~/.hermes/profiles/*/config.yaml 2>/dev/null | head
```

**有** → 直接用。**没有** → 生成并告诉用户：

```bash
KEY=$(openssl rand -hex 24)
echo "把这个保存好，等下要填进手机：$KEY"
```

然后在对应的 `config.yaml` 里加（**先备份**）：

```yaml
platforms:
  api_server:
    enabled: true
    host: 100.x.y.z      # 你的 Tailscale IP，不要写 0.0.0.0
    port: 8642
    api_key: <上面那个 key>
```

重启 gateway，然后验证：

```bash
curl -s http://100.x.y.z:8642/v1/models -H "Authorization: Bearer $KEY"
```

**预期**：`{"object":"list","data":[{"id":"..."}]}`

**失败回退**：
- `Connection refused` → gateway 没起，或 host/port 不对
- `401` → key 不一致
- 超时 → 绑错 IP 了（绑了 127.0.0.1 手机永远连不上）

### 3.5 装 CLI

```bash
npm i -g github:zyxyzhr/hermes-remote-kit --install-links
hermes-remote --version    # 预期打印 0.1.0
```

**`--install-links` 必须带**：缺了它 npm 会装出指向 cache 临时目录的悬空链接，包是空的，
之后每条命令都报 `Cannot find module ...in\hermes-remote.js`。

**预期**：`0.1.0`。本包未发布到 npm registry（发布需硬件安全密钥），只能从 GitHub 装。

**失败回退**：不装也行，把下面所有 `hermes-remote` 换成
`npx --yes github:zyxyzhr/hermes-remote-kit`。

### 4. 配客户端

```bash
hermes-remote init --base http://100.x.y.z:8642 --key "$KEY" --model mobile
```

**预期**：写入 `android/assets/config.json`，打印地址和模型。

> 也可以不传 `--key`，让用户在 App 里填。key 不进构建产物更安全。

### 5. 出包

```bash
hermes-remote build
```

**预期**：最后一行 `OK .../hermes-remote-<version>.apk (NNNNNN bytes)`。

**失败回退**：
- `找不到 JDK` → 第 0 步没做
- `SDK 里找不到 aapt2` → `ANDROID_HOME` 指错，或 build-tools 没装
- `缺少签名文件` → 按提示跑 `keytool`，或先用 `--debug` 验证编译
- `python 找不到` → 装 python3，或检查 PATH

自检产物：

```bash
"$ANDROID_HOME"/build-tools/*/aapt2 dump badging android/build/*.apk | head -3
```

**预期**：`package: name='dev.hermes.remote' versionCode='1' versionName='0.1.0'`

### 6. 装到手机

手机需要：开 USB 调试 → 数据线连上 → 手机上点「允许」。

```bash
adb devices            # 只应有一个 device，不能是 unauthorized
hermes-remote install
```

**预期**：`Success`

**失败回退**：
- `unauthorized` → 手机上重新允许
- `INSTALL_FAILED_UPDATE_INCOMPATIBLE` → 签名和已装的不一致，`adb uninstall dev.hermes.remote` 后重装（会丢历史）
- 无线调试：`adb connect <手机IP>:5555`

### 7. 端到端验证

1. 打开 App，设置面板填 `http://100.x.y.z:8642`、key、模型名
2. 发一句 `你好`
3. **预期**：几秒内开始出字（流式），不是等半天一次性蹦出来

**失败回退**：
- 一直转圈 → 手机没连上 Tailscale（手机端开 App 确认）
- 立刻报错 → key / 地址不对，回第 3 步
- 出字但中断 → 查服务器 gateway 日志，看是不是 SSE 被中间层截断

### 8. 收尾

```bash
hermes-remote doctor    # 应该全绿
```

然后给用户汇报三件事：APK 路径、服务器地址、验证结果。不要汇报你跑了哪些命令。

## 常见误判（别自己加戏）

| 现象 | 别急着修 | 先确认 |
|---|---|---|
| 手机上「思考过程」出现两份 | 不是服务端发了两次 | 服务端日志里每轮只有一条 inbound，问题在客户端渲染重入 |
| 连接报 `connection abort` | 不是 300s 读超时 | 服务端 SSE 每 10s 有心跳，超时不会闲着 |
| Tailscale 节点显示 `idle` | 不是离线 | `idle` 是「最近没有流量」，不是「不可达」 |
| `adb devices` 空 | 不是驱动问题 | 先看手机上有没有弹「允许 USB 调试」 |

更多见 [docs/pitfalls.md](docs/pitfalls.md)。
