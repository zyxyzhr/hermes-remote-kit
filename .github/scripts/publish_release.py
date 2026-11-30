#!/usr/bin/env python3
"""发布 GitHub Release 并上传 APK。

为什么不用 gh CLI / softprops action：
  - softprops 在 release 已存在时不覆盖 notes
  - gh CLI 失败时若被 heredoc 吞掉命令，步骤仍然显示绿色（踩过）

这里每一步都显式检查状态码，任何失败都抛异常 → 步骤变红。
不依赖第三方库，只用标准库 + GITHUB_TOKEN。

环境变量：
  GH_TOKEN    必填（workflow 里是 ${{ github.token }}）
  GITHUB_REPOSITORY   owner/repo（Actions 自动提供）
  TAG          tag 名，如 v0.1.0
  APK          相对仓库根的 apk 路径
  NAME         apk 文件名
  SHA256       构建产物的 sha256
  SIGNED       "true" / "false"
  BODY_FILE    可选，预先生成的 markdown 正文
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.github.com"
UPLOADS = "https://uploads.github.com"


def req(method, url, token, data=None, raw=None, headers=None):
    h = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "hermes-remote-kit-ci",
    }
    if headers:
        h.update(headers)
    body = None
    if raw is not None:
        body = raw
        h["Content-Type"] = "application/octet-stream"
    elif data is not None:
        body = json.dumps(data).encode()
        h["Content-Type"] = "application/json"
    r = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            payload = resp.read()
            return resp.status, (json.loads(payload) if payload else {})
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:500]
        return e.code, {"error": detail}


def main() -> int:
    token = os.environ["GH_TOKEN"]
    repo = os.environ["GITHUB_REPOSITORY"]
    tag = os.environ["TAG"]
    apk = os.environ["APK"]
    name = os.environ["NAME"]
    sha = os.environ.get("SHA256", "")
    signed = os.environ.get("SIGNED", "false") == "true"

    if signed:
        install = "**已签名**，直接 `adb install -r` 或点开安装。"
    else:
        install = (
            "**未签名**，先自己签一下：\n\n"
            "```bash\n"
            f"apksigner sign --ks your.keystore --out signed.apk {name}\n"
            "adb install -r signed.apk\n"
            "```"
        )

    body = f"""## 安装

`{name}`

{install}

- sha256：`{sha}`
- 由 GitHub Actions 在 ubuntu 构建（JDK 17 + build-tools 34），与本地构建产物不保证字节一致

## 自己构建（推荐，能用自己的签名）

```bash
git clone https://github.com/{repo}.git
cd {repo.split('/')[-1]}
npx hermes-remote-kit doctor
npx hermes-remote-kit build
npx hermes-remote-kit install
```

说明见 [README](https://github.com/{repo}#readme)，踩坑清单见 [docs/pitfalls.md](https://github.com/{repo}/blob/main/docs/pitfalls.md)。
"""

    # 1. 看 release 是否已存在
    status, rel = req("GET", f"{API}/repos/{repo}/releases/tags/{tag}", token)
    if status == 200:
        rid = rel["id"]
        print(f"release exists: id={rid}, draft={rel.get('draft')}")
        # 先把旧 asset 删干净，避免重发 tag 时堆一堆历史文件
        for a in rel.get("assets", []):
            st, _ = req("DELETE", f"{API}/repos/{repo}/releases/assets/{a['id']}", token)
            print(f"  delete asset {a['name']}: {st}")
        st, rel = req(
            "PATCH",
            f"{API}/repos/{repo}/releases/{rid}",
            token,
            data={"tag_name": tag, "name": tag, "body": body, "draft": False, "prerelease": False},
        )
        if st >= 300:
            print(f"::error::PATCH failed {st}: {rel}")
            return 1
        rid = rel["id"]
    elif status == 404:
        st, rel = req(
            "POST",
            f"{API}/repos/{repo}/releases",
            token,
            data={"tag_name": tag, "name": tag, "body": body, "draft": False, "prerelease": False},
        )
        if st >= 300:
            print(f"::error::create failed {st}: {rel}")
            return 1
        rid = rel["id"]
        print(f"release created: id={rid}")
    else:
        print(f"::error::lookup failed {st}: {rel}")
        return 1

    # 2. 上传 apk
    if not os.path.isfile(apk):
        print(f"::error::apk not found: {apk}")
        return 1
    with open(apk, "rb") as fh:
        blob = fh.read()
    st, asset = req(
        "POST",
        f"{UPLOADS}/repos/{repo}/releases/{rid}/assets?name={urllib.parse.quote(name)}",
        token,
        raw=blob,
    )
    if st >= 300:
        print(f"::error::upload failed {st}: {asset}")
        return 1
    print(f"asset uploaded: {asset.get('name')} {asset.get('size')} bytes")
    print(f"release url: {rel.get('html_url')}")

    # 3. 二次确认（读回来看)
    st, check = req("GET", f"{API}/repos/{repo}/releases/tags/{tag}", token)
    if st != 200:
        print(f"::error::verify failed {st}")
        return 1
    assets = [a["name"] for a in check.get("assets", [])]
    print(f"verified: draft={check.get('draft')} assets={assets} body_len={len(check.get('body') or '')}")
    if name not in assets:
        print("::error::asset missing after upload")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
