#!/usr/bin/env python3
"""把编译好的 classes.dex 塞进 aapt2 link 出来的 APK 里。

为什么不用 zip/jar：jar uf 会重打包整个 zip，可能把 resources.arsc 压成
DEFLATED；Android 11+ 要求 resources.arsc 必须是不压缩且 4 字节对齐，否则
install 阶段直接拒装。这里逐条保留原条目的压缩方式与属性，只追加 classes.dex。

用法：python add_dex.py app-unsigned.apk classes.dex
"""
import os
import sys
import zipfile


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: add_dex.py <apk> <classes.dex>", file=sys.stderr)
        return 2
    apk, dex = sys.argv[1], sys.argv[2]
    if not os.path.isfile(dex):
        print(f"classes.dex not found: {dex}", file=sys.stderr)
        return 1

    tmp = apk + ".tmp"
    with zipfile.ZipFile(apk, "r") as zin, zipfile.ZipFile(tmp, "w") as zout:
        for item in zin.infolist():
            if item.filename == "classes.dex":
                continue  # 重复构建时先丢掉旧的
            info = zipfile.ZipInfo(item.filename, date_time=item.date_time)
            info.compress_type = item.compress_type
            info.external_attr = item.external_attr
            zout.writestr(info, zin.read(item.filename))
        info = zipfile.ZipInfo("classes.dex", date_time=(1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        with open(dex, "rb") as fh:
            zout.writestr(info, fh.read())
    os.replace(tmp, apk)
    print(f"added classes.dex -> {apk}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
