#!/usr/bin/env python3
"""从 AndroidManifest.xml 读出 versionName，供构建脚本拼产物文件名。"""
import pathlib
import re

t = pathlib.Path("AndroidManifest.xml").read_text(encoding="utf-8")
m = re.search(r'versionName="([^"]+)"', t)
print(m.group(1) if m else "0.0.0")
