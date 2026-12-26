#!/bin/zsh
cd "$(dirname "$0")" || exit 1
PORT=$(node -e "console.log(require('./config.json').port)")
if lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  open "http://127.0.0.1:$PORT"
  exit 0
fi
nohup node server.mjs > server.log 2>&1 &
for i in {1..30}; do
  sleep 0.2
  if lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then break; fi
done
open "http://127.0.0.1:$PORT"
