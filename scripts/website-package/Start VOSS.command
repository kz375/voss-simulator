#!/bin/zsh
set -eu
cd -- "${0:A:h}"
path=(/opt/homebrew/bin /usr/local/bin $path)
if ! command -v python3 >/dev/null; then
  print -u2 '需要 Python 3 启动本地网页。已有网页服务器时，可以直接提供 site 目录。'
  exit 1
fi
exec python3 ./serve.py "$@"
