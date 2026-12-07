"""Serve the packaged VOSS website on this computer."""
import argparse
import errno
import json
import os
import threading
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


class WebsiteHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
        ".v5blocks": "application/octet-stream",
    }

    def end_headers(self):
        if urlsplit(self.path).path in ("/", "/index.html", "/voss-app.json"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def start_server(site, port):
    handler = partial(WebsiteHandler, directory=str(site))
    ports = (0,) if port == 0 else range(port, min(port + 10, 65536))
    for candidate in ports:
        try:
            return ThreadingHTTPServer(("127.0.0.1", candidate), handler)
        except OSError as error:
            if error.errno != errno.EADDRINUSE:
                raise
    raise OSError(f"端口 {port} 附近已占用。用 --port 指定另一端口。")


def main():
    parser = argparse.ArgumentParser(description="启动 VOSS 本地网页")
    parser.add_argument("--port", type=int, default=os.environ.get("VOSS_PORT", "4173"))
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("端口须在 0 到 65535 之间")

    site = Path(__file__).resolve().parent / "site"
    if not (site / "index.html").is_file():
        parser.exit(1, "找不到 site/index.html。请完整解压网页包。\n")
    try:
        version = json.loads((site / "voss-app.json").read_text(encoding="utf-8"))["version"]
        server = start_server(site, args.port)
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"VOSS 启动失败 · {error}\n")

    with server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"VOSS v{version} 正在运行 · {url}", flush=True)
        print("保持终端开启。按 Ctrl+C 停止。", flush=True)
        if not args.no_browser:
            threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nVOSS 已停止。")


if __name__ == "__main__":
    main()
