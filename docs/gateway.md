# 服务器端：Hermes api_server

## 最小配置

```yaml
# ~/.hermes/config.yaml 或 ~/.hermes/profiles/<name>/config.yaml
platforms:
  api_server:
    enabled: true
    host: 100.x.y.z          # Tailscale IP，不要 0.0.0.0
    port: 8642
    api_key: <随机 48 位>
```

生成 key：

```bash
openssl rand -hex 24
```

然后重启 gateway。

## 验证

```bash
# 通了但没鉴权 → 401
curl -si http://100.x.y.z:8642/v1/models | head -1

# 带 key → 200 + 模型列表
curl -s http://100.x.y.z:8642/v1/models -H "Authorization: Bearer $KEY"
```

## 用 profile 隔离

如果不想让手机端的对话和桌面端的会话混在一起，给手机单独建一个 profile：

```bash
hermes --profile mobile ...
```

这样手机端的会话记录、记忆、skill 都在 `~/.hermes/profiles/mobile/` 下，互不干扰。`config.json` 里的 `model` 字段就是 profile 名。

## 鉴权

- `api_key` 是 Bearer token，放在 `Authorization: Bearer <key>` 头里
- 客户端（`config.json` 的 `key`）必须一致
- 401 = 地址通、key 错；超时 = 地址不通

**不要把 key 打进 APK 的 assets 里分发。** 本项目的做法是 `config.json` 里 key 留空，首次启动在 App 设置面板里填，存 localStorage。

## SSE 格式

```
HTTP/1.1 200 OK
Content-Type: text/event-stream

data: {"id":"...","choices":[{"delta":{"role":"assistant"}}]}

data: {"id":"...","choices":[{"delta":{"content":"你"}}]}

data: {"id":"...","choices":[{"delta":{"content":"好"}}]}

: keepalive

data: [DONE]
```

客户端要处理的三件事：
1. `data: [DONE]` 是正常结束标记，不是错误
2. `:` 开头是注释（心跳），忽略
3. 一行 `data:` 可能跨多个 TCP 包，要按 `\n\n` 分帧

## CORS

如果从浏览器（而不是 App）直接调，需要服务端允许跨域。App 走 OkHttp 不受 CORS 限制，所以本项目默认不管这块。

## 端口选择

8642 是 Hermes 默认的 api_server 端口。如果你有多个 profile 或多个实例，注意别撞端口：

```bash
netstat -ano | grep 8642      # Windows
ss -ltnp | grep 8642          # Linux
```
