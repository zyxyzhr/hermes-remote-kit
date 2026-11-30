#!/usr/bin/env bash
# 构建 Hermes Remote APK —— 不需要 Gradle，只需要 JDK 17+ 和 Android SDK
# 用法：./build.sh            构建 release（需要 keystore）
#       ./build.sh --debug    构建未签名的 debug 包（不需要 keystore）
set -euo pipefail
cd "$(dirname "$0")"

# 原生工具（javac/aapt2/d8）不认 MSYS 的 /c/... 路径，统一转成 C:/... 形式
native() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi
}

die() { printf '\033[31m[error]\033[0m %s\n' "$*" >&2; exit 1; }
step() { printf '\033[36m==>\033[0m %s\n' "$*"; }

# ---------- 1. JDK ----------
JAVA_HOME="${JAVA_HOME:-}"
if [ -z "$JAVA_HOME" ] || [ ! -x "$(native "$JAVA_HOME")/bin/javac" ] && [ ! -f "$JAVA_HOME/bin/javac.exe" ]; then
  if command -v javac >/dev/null 2>&1; then
    JAVA_HOME="$(dirname "$(dirname "$(command -v javac)")")"
  fi
fi
[ -n "$JAVA_HOME" ] || die "找不到 JDK。装 JDK 17+ 后设置 JAVA_HOME，或把 javac 放进 PATH。"
JAVAC="$JAVA_HOME/bin/javac"
JAR="$JAVA_HOME/bin/jar"
[ -f "$JAVAC" ] || [ -f "$JAVAC.exe" ] || die "JAVA_HOME 下没有 javac：$JAVA_HOME"
JAVA_VER="$("$JAVA_HOME/bin/java" -version 2>&1 | head -1 | sed -E 's/.*"([0-9]+).*/\1/')"
[ "${JAVA_VER:-0}" -ge 17 ] || die "需要 JDK 17 及以上，当前：$JAVA_VER"

# ---------- 2. Android SDK ----------
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$SDK" ] || die "找不到 Android SDK。设置 ANDROID_HOME 指向 SDK 根目录。"
# 有人习惯写 D:\ai-tools\android-sdk，bash 里反斜杠是转义符，统一转成正斜杠
SDK="${SDK//\\//}"
JAVA_HOME="${JAVA_HOME//\\//}"

# 同时在标准布局（build-tools/、platforms/）和扁平布局里找
find_in_sdk() {
  local name="$1"; shift
  local hit
  for pat in "$@"; do
    hit=$(ls -1d $SDK/$pat 2>/dev/null | sort -V | tail -1 || true)
    [ -n "$hit" ] && { printf '%s' "$hit"; return 0; }
  done
  return 1
}

AAPT2=$(find_in_sdk aapt2 "build-tools/*/aapt2.exe" "build-tools/*/aapt2" "android-*/aapt2.exe" "android-*/aapt2") \
  || die "SDK 里找不到 aapt2（试过 build-tools/*/ 和 android-*/）"
D8=$(find_in_sdk d8 "build-tools/*/d8.bat" "build-tools/*/d8" "android-*/d8.bat" "android-*/d8") \
  || die "SDK 里找不到 d8"
ZIPALIGN=$(find_in_sdk zipalign "build-tools/*/zipalign.exe" "build-tools/*/zipalign" "android-*/zipalign.exe" "android-*/zipalign") \
  || die "SDK 里找不到 zipalign"
APKSIGNER=$(find_in_sdk apksigner "build-tools/*/apksigner.bat" "build-tools/*/apksigner" "android-*/apksigner.bat" "android-*/apksigner") \
  || die "SDK 里找不到 apksigner"
ANDROID_JAR=$(find_in_sdk android.jar "platforms/android-*/android.jar" "*ext*/android.jar") \
  || die "SDK 里找不到 android.jar（试过 platforms/android-* 和 *ext*/）"

step "JDK       $JAVA_HOME"
step "SDK       $SDK"
step "aapt2     $AAPT2"
step "android.jar $ANDROID_JAR"

# ---------- 3. 编译 ----------
rm -rf classes dex build
mkdir -p classes dex build

SRC=$(find src -name '*.java' | tr '\n' ' ')
[ -n "$SRC" ] || die "src 下没有 .java"

step "[1/6] javac --release 8"
# --release 8 + android.jar：只用一套 JDK 就能编译，不必再装 JDK 8
"$JAVAC" -encoding UTF-8 --release 8 -nowarn -classpath "$(native "$ANDROID_JAR")" -d "$(native classes)" $SRC

step "[2/6] jar -> classes.jar"
"$JAR" cf classes.jar -C classes .

step "[3/6] d8 -> classes.dex"
export JAVA_HOME
if [ "${D8##*.}" = "bat" ]; then
  MSYS_NO_PATHCONV=1 cmd.exe /c "$(native "$(dirname "$D8")")\\d8.bat" --release --min-api 28 --lib "$(native "$ANDROID_JAR")" --output dex classes.jar
else
  "$D8" --release --min-api 28 --lib "$(native "$ANDROID_JAR")" --output dex classes.jar
fi
[ -f dex/classes.dex ] || die "d8 没有产出 dex/classes.dex"

step "[4/6] aapt2 compile + link + 塞 dex"
"$AAPT2" compile --dir res -o build/res.zip
"$AAPT2" link --manifest AndroidManifest.xml -I "$(native "$ANDROID_JAR")" -A assets -R build/res.zip --auto-add-overlay -o build/app-unsigned.apk
PY="$(command -v python3 || command -v python || true)"
[ -n "$PY" ] || die "找不到 python3（塞 dex 用）"
"$PY" "$(native tools/add_dex.py)" "$(native build/app-unsigned.apk)" "$(native dex/classes.dex)"

step "[5/6] zipalign"
"$ZIPALIGN" -f -p 4 build/app-unsigned.apk build/app-aligned.apk

# ---------- 4. 签名 ----------
KS_DIR="keystore"
KS="$KS_DIR/release.keystore"
PROPS="$KS_DIR/keystore.properties"

if [ "${1:-}" = "--debug" ]; then
  step "[6/6] 跳过签名（--debug）"
  VER="$(grep -o 'versionName="[^"]*"' AndroidManifest.xml | head -1 | cut -d'"' -f2)"
  UNSIGNED="build/hermes-remote-${VER}-unsigned.apk"
  cp build/app-aligned.apk "$UNSIGNED"
  printf '\n\033[32mOK\033[0m %s\n' "$(pwd)/$UNSIGNED"
  exit 0
fi

if [ ! -f "$KS" ] || [ ! -f "$PROPS" ]; then
  cat >&2 <<EOF

$(printf '\033[31m[error]\033[0m') 缺少签名文件：$KS_DIR/release.keystore 或 $KS_DIR/keystore.properties

生成一套（只需一次，keystore 不要提交到仓库）：

  mkdir -p $KS_DIR
  keytool -genkeypair -v -keystore $KS_DIR/release.keystore -alias hermes \\
    -keyalg RSA -keysize 2048 -validity 10000 \\
    -storepass 你的密码 -keypass 你的密码 \\
    -dname "CN=Hermes Remote, OU=Dev, O=Personal, L=City, S=State, C=CN"

  cat > $KS_DIR/keystore.properties <<PROPS
storeFile=release.keystore
storePassword=你的密码
keyAlias=hermes
keyPassword=你的密码
PROPS

或者先出未签名包：./build.sh --debug
EOF
  exit 1
fi

# shellcheck disable=SC1090
. "$PROPS"
STORE_PASS="${storePassword:?keystore.properties 缺少 storePassword}"
KEY_ALIAS="${keyAlias:?keystore.properties 缺少 keyAlias}"
KEY_PASS="${keyPassword:-$STORE_PASS}"

step "[6/6] apksigner sign"
OUT="build/hermes-remote-$(grep -o 'versionName="[^"]*"' AndroidManifest.xml | head -1 | cut -d'"' -f2).apk"
if [ "${APKSIGNER##*.}" = "bat" ]; then
  MSYS_NO_PATHCONV=1 cmd.exe /c "$(native "$(dirname "$APKSIGNER")")\\apksigner.bat" sign \
    --ks "$(native "$(pwd)/$KS_DIR/$storeFile")" --ks-pass "pass:$STORE_PASS" \
    --key-pass "pass:$KEY_PASS" --ks-key-alias "$KEY_ALIAS" \
    --out "$(native "$(pwd)/$OUT")" "$(native "$(pwd)/build/app-aligned.apk")"
else
  "$APKSIGNER" sign --ks "$(native "$(pwd)/$KS_DIR/$storeFile")" --ks-pass "pass:$STORE_PASS" \
    --key-pass "pass:$KEY_PASS" --ks-key-alias "$KEY_ALIAS" \
    --out "$(native "$(pwd)/$OUT")" "$(native "$(pwd)/build/app-aligned.apk")"
fi

step "verify"
if [ "${APKSIGNER##*.}" = "bat" ]; then
  MSYS_NO_PATHCONV=1 cmd.exe /c "$(native "$(dirname "$APKSIGNER")")\\apksigner.bat" verify --print-certs "$(native "$(pwd)/$OUT")" | head -5
else
  "$APKSIGNER" verify --print-certs "$(native "$(pwd)/$OUT")" | head -5
fi

printf '\n\033[32mOK\033[0m %s  (%s bytes)\n' "$(pwd)/$OUT" "$(stat -c%s "$OUT" 2>/dev/null || stat -f%z "$OUT")"
