# Tailscale 组网

## 一句话

在两台机器（和一台手机）上装 Tailscale 并登录**同一个账号**，它们就自动获得 `100.x.y.z` 的私有 IP，互相可达，流量端到端加密。

## 安装

| 平台 | 命令 |
|---|---|
| Windows | `winget install tailscale.tailscale` 或官网下载安装包 |
| macOS | `brew install --cask tailscale` |
| Linux | `curl -fsSL https://tailscale.com/install.sh \| sh` |
| Android | Play 商店搜 Tailscale |

登录后确认：

```bash
tailscale status
# 100.101.102.103  desktop      you@  windows  -
# 100.107.108.109  phone        you@  android  idle
# 100.104.105.106  laptop       you@  windows  -
```

`tailscale ip -4` 拿本机 IP，填进 `api_server` 的 `host`。

## 关键概念

**direct vs derp**：`tailscale status` 每行末尾如果是 `direct 1.2.3.4:41641`，说明打洞成功，速度接近直连；如果是 `relay "tok"`，说明走 DERP 中继（Tailscale 的 TURN 服务器），延迟高、带宽低但能通。

**idle ≠ offline**：`idle` 是「最近没有流量」，节点仍可达。真正离线会显示 `offline`。

**MagicDNS**：开启后可以用 `desktop-fptekfc` 这种主机名代替 IP。不建议在 `config.json` 里用主机名 —— 手机端的 DNS 解析依赖 Tailscale 的 DNS 配置，而 Android 的 Tailscale 有时不接管系统 DNS，用 IP 最稳。

## ACL（可选但推荐）

Tailscale 默认「同账号内全通」。如果账号里还有别的设备，建议收窄到只允许手机访问特定端口：

```jsonc
// Tailscale 管理后台 → Access Controls
{
  "acls": [
    { "action": "accept", "src": ["tag:phone"], "dst": ["tag:server:8642"] },
    { "action": "accept", "src": ["tag:laptop"], "dst": ["tag:server:8642"] }
  ],
  "tagOwners": {
    "tag:phone":  ["autogroup:admin"],
    "tag:server": ["autogroup:admin"],
    "tag:laptop": ["autogroup:admin"]
  }
}
```

## 常见问题

**手机连上了但 App 连不上**
1. 手机端 Tailscale App 是否在运行（Android 会在省电模式下杀它）
2. 手机浏览器直接开 `http://100.x.y.z:8642/v1/models`，能看到 401 就说明网络通了（401 = 通了但没鉴权）
3. 服务器防火墙：Windows Defender 默认可能拦 8642 入站。绑 Tailscale IP 一般不需要放行，但首次监听时可能弹窗，要点「允许」

**速度慢**
`tailscale status` 看是不是 `relay`。是的话说明 UDP 打洞失败（常见于对称 NAT / 公司网络），只能忍，或者开 Tailscale 的 DERP 就近节点。

**IP 会变吗**
同一账号内 IP 是稳定的（绑定设备 ID），重装系统才会变。如果变了，改 `config.json` 即可。

**要不要开 exit node**
不要。exit node 是把所有流量走某台机器出去，和这里的需求无关，开了反而拖慢。
