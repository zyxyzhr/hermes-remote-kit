# hermes-remote-kit

把 Hermes Agent 装进口袋：Android WebView 壳 + Tailscale 组网 + 一个能告诉你「整条链路哪一段断了」的 doctor。

```bash
npx hermes-remote-kit doctor    # 体检
npx hermes-remote-kit init      # 配服务器地址和 key
npx hermes-remote-kit build     # 出 APK
npx hermes-remote-kit install   # adb 装到手机
```

`build` 需要在仓库目录里跑（它要找 `android/` 工程）：

```bash
git clone https://github.com/zyxyzhr/hermes-remote-kit.git
cd hermes-remote-kit
npx hermes-remote-kit doctor
```

依赖：JDK 17+、Android SDK（build-tools 34 + platforms;android-34）、Python 3.8+、可选 adb / Tailscale。

完整文档见仓库 README 和 `docs/pitfalls.zh-CN.md`。
