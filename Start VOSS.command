#!/bin/zsh
set -eu
cd -- "${0:A:h}"
path=(/opt/homebrew/bin /usr/local/bin $path)
command -v node >/dev/null || { print -u2 '需要 Node.js 22.12 LTS 或更新版本。'; exit 1; }
command -v npm >/dev/null || { print -u2 '找不到 npm。'; exit 1; }
node -e 'let [a,b]=process.versions.node.split(".").map(Number);if(!(a===22&&b>=12||a>=24))process.exit(1)' ||
  { print -u2 '此构建需要 Node.js 22.12 或 24 及以上版本。'; exit 1; }
[[ -x node_modules/.bin/vite ]] || npm ci --no-audit --no-fund
port=${VOSS_PORT:-4173}
[[ "$port" == <1-65535> ]] || { print -u2 'VOSS_PORT 必须为有效端口。'; exit 1; }
version=$(node -p 'require("./public/voss-app.json").version')
same_build() {
  curl -fsS --max-time 2 "${url}voss-app.json" 2>/dev/null | node -e '
    let manifest="";
    process.stdin.on("data",chunk=>manifest+=chunk);
    process.stdin.on("end",()=>{
      try {
        const {id,version}=JSON.parse(manifest);
        if(id!=="voss-studio" || version!==process.argv[1]) process.exitCode=1;
      } catch { process.exitCode=1; }
    });
  ' "$version"
}
for attempt in {1..10}; do
  url="http://127.0.0.1:$port/"
  if same_build; then
    open "$url"
    print "VOSS v$version 正在运行于 $url"
    exit 0
  fi
  if ! lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    break
  fi
  if (( attempt == 10 || port >= 65535 )); then
    print -u2 "附近的端口已被占用。请设置 VOSS_PORT。"
    exit 1
  fi
  port=$((port+1))
done
if [[ ${1:-} == --dev ]]; then
  npm run dev -- --port "$port" --strictPort &
elif [[ $# == 0 ]]; then
  npm run build
  npm run preview -- --port "$port" --strictPort &
else
  print -u2 '用法：Start VOSS.command [--dev]'
  exit 1
fi
voss_pid=$!
trap 'kill "$voss_pid" 2>/dev/null || true' EXIT INT TERM
for attempt in {1..60}; do
  if same_build; then
    open "$url"
    print "VOSS v$version 正在运行于 $url"
    wait "$voss_pid"
    exit $?
  fi
  kill -0 "$voss_pid" 2>/dev/null || break
  sleep 0.2
done
print -u2 "VOSS 网页在端口 $port 启动失败，请查看上方日志。"
exit 1
