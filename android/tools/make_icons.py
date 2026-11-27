# -*- coding: utf-8 -*-
"""生成 Hermes 手机端启动图标资源 (res/mipmap-*)。

源图: tools/hermes-logo.png (Hermes Agent 官方黑白插画头 + 文字)
头像区域取自像素分析: rows 46-182, cols 172-303 (132x137)，文字行 208-251 不取。

产物 (相对 apk_v13/):
  res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png            传统图标
  res/mipmap-*/ic_launcher_round.png                                     传统圆形
  res/mipmap-*/ic_launcher_foreground.png                                自适应前景 (108dp)
  res/mipmap-anydpi-v26/ic_launcher.xml, ic_launcher_round.xml            自适应图标
  res/values/colors.xml                                                  ic_launcher_background
  tools/preview_icon.png                                                 预览 (圆形 + 圆角方)
"""
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
PROJ = os.path.dirname(HERE)
RES = os.path.join(PROJ, "res")
SRC = os.path.join(HERE, "hermes-logo.png")

HEAD_PAD = 10                    # 头像四周补白，避免贴边
HEAD_BOX = (172 - HEAD_PAD, 46 - HEAD_PAD, 304 + HEAD_PAD, 183 + HEAD_PAD)
DENS = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}

FG_RATIO = 0.62      # 自适应: 头像高度占 108dp 画布 (内容正好落在 66dp 安全区)
LEGACY_RATIO = 0.72  # 传统图标: 头像高度占图标边长
ROUND_RATIO = 0.66   # 圆形图标
WHITE = (255, 255, 255, 255)


def load_head():
    im = Image.open(SRC).convert("RGBA")
    head = im.crop(HEAD_BOX)
    # 头像以外的纯白压成不透明白底块即可（与原图观感一致）
    bg = Image.new("RGBA", head.size, WHITE)
    bg.alpha_composite(head)
    return bg


def fit_on(canvas_px, ratio, head, bg=WHITE, circle=False):
    """把头像按 ratio 缩放后居中放到 canvas 上。"""
    out = Image.new("RGBA", (canvas_px, canvas_px), bg)
    h = max(1, int(round(canvas_px * ratio)))
    w = max(1, int(round(h * head.width / head.height)))
    art = head.resize((w, h), Image.LANCZOS)
    out.alpha_composite(art, ((canvas_px - w) // 2, (canvas_px - h) // 2))
    if circle:
        mask = Image.new("L", (canvas_px, canvas_px), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, canvas_px - 1, canvas_px - 1), fill=255)
        out.putalpha(mask)
    return out


def main():
    head = load_head()
    for name, f in DENS.items():
        d = os.path.join(RES, "mipmap-" + name)
        os.makedirs(d, exist_ok=True)
        # 传统图标 48dp
        base = int(round(48 * f))
        fit_on(base, LEGACY_RATIO, head).save(os.path.join(d, "ic_launcher.png"))
        fit_on(base, ROUND_RATIO, head, circle=True).save(os.path.join(d, "ic_launcher_round.png"))
        # 自适应前景 108dp, 画布外透明
        fg = int(round(108 * f))
        fit_on(fg, FG_RATIO, head, bg=(255, 255, 255, 0)).save(
            os.path.join(d, "ic_launcher_foreground.png"))

    anydpi = os.path.join(RES, "mipmap-anydpi-v26")
    os.makedirs(anydpi, exist_ok=True)
    layered = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@color/ic_launcher_background" />\n'
        '    <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n'
        '</adaptive-icon>\n'
    )
    for fn in ("ic_launcher.xml", "ic_launcher_round.xml"):
        with open(os.path.join(anydpi, fn), "w", encoding="utf-8", newline="\n") as fp:
            fp.write(layered)

    values = os.path.join(RES, "values")
    os.makedirs(values, exist_ok=True)
    with open(os.path.join(values, "colors.xml"), "w", encoding="utf-8", newline="\n") as fp:
        fp.write('<?xml version="1.0" encoding="utf-8"?>\n'
                 '<resources>\n'
                 '    <color name="ic_launcher_background">#FFFFFF</color>\n'
                 '</resources>\n')

    # 预览: 左侧圆形、右侧圆角方(模拟启动器裁切)
    P = 512
    prev = Image.new("RGBA", (P * 2 + 30, P), (32, 32, 32, 255))
    prev.alpha_composite(fit_on(P, LEGACY_RATIO, head, circle=True), (0, 0))
    sq = fit_on(P, LEGACY_RATIO, head)
    mask = Image.new("L", (P, P), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, P - 1, P - 1), radius=int(P * 0.22), fill=255)
    sq.putalpha(mask)
    prev.alpha_composite(sq, (P + 30, 0))
    prev.save(os.path.join(HERE, "preview_icon.png"))
    print("OK res in", RES)
    print("preview", os.path.join(HERE, "preview_icon.png"))


if __name__ == "__main__":
    main()
