"""Archive the built VOSS website, launcher, and runtime license texts."""
import argparse
import base64
import html
import json
import re
import subprocess
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]


def runtime_licenses():
    tree = subprocess.check_output(
        ["npm", "ls", "--omit=dev", "--all", "--parseable"], cwd=ROOT, text=True
    )
    for directory in sorted(set(Path(line) for line in tree.splitlines())):
        if directory == ROOT:
            continue
        metadata = json.loads((directory / "package.json").read_text(encoding="utf-8"))
        name = metadata["name"].replace("/", "__") + "-" + metadata["version"]
        for item in directory.iterdir():
            if item.is_file() and item.name.lower().startswith(("license", "notice", "copying")):
                yield item, Path(name) / item.name


def offline_page(licenses):
    directory = ROOT / ".offline-build"
    entry = (directory / "index.html").read_text(encoding="utf-8")
    reference = base64.b64encode((ROOT / "public" / "reference" / "v32.v5blocks").read_bytes()).decode("ascii")
    icon = base64.b64encode((ROOT / "public" / "favicon.svg").read_bytes()).decode("ascii")

    def asset(match):
        return (directory / match[1]).read_text(encoding="utf-8")

    def inline_module(match):
        script = re.sub(r"</script", lambda tag: tag[0].replace("/", r"\/"), asset(match), flags=re.IGNORECASE)
        return (f'<script type="application/octet-stream" id="voss-reference">{reference}</script>'
                f'<script type="module">{script}</script>')

    entry, scripts = re.subn(r'<script type="module" crossorigin src="(\./assets/[^"]+)"></script>', inline_module, entry)
    entry, styles = re.subn(r'<link rel="stylesheet" crossorigin href="(\./assets/[^"]+)">', lambda m: f"<style>{asset(m)}</style>", entry)
    if scripts != 1 or styles != 1:
        raise ValueError("离线页面需要一个 JavaScript 入口和一个样式表。")
    entry = entry.replace('href="/favicon.svg"', f'href="data:image/svg+xml;base64,{icon}"', 1)
    notices = "\n\n".join(f"{name}\n{path.read_text(encoding='utf-8')}" for path, name in licenses)
    return entry.replace("</body>", f'<template id="voss-licenses"><pre>{html.escape(notices)}</pre></template></body>', 1)


def main():
    parser = argparse.ArgumentParser(description="打包已构建的 VOSS 网页")
    parser.add_argument("archive", type=Path)
    parser.add_argument("--offline-html", type=Path)
    args = parser.parse_args()
    output = args.archive.resolve()
    dist = ROOT / "dist"
    if not all((dist / item).is_file() for item in ("index.html", "voss-app.json", "reference/v32.v5blocks")):
        parser.exit(1, "缺少生产文件。先运行 npm run build -- --base ./。\n")
    if "./assets/" not in (dist / "index.html").read_text(encoding="utf-8"):
        parser.exit(1, "请使用 --base ./ 构建可移植网页。\n")

    manifest = json.loads((dist / "voss-app.json").read_text(encoding="utf-8"))
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    if manifest != {"id": "voss-studio", "version": version}:
        parser.exit(1, "生产文件的版本与项目版本不一致。请重新构建。\n")
    archive_root = Path(f"VOSS-Website-v{version}")

    licenses = list(runtime_licenses())
    offline = offline_page(licenses)
    output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=output.parent, suffix=".zip", delete=False) as temporary:
        path = Path(temporary.name)
    try:
        with ZipFile(path, "w", ZIP_DEFLATED, compresslevel=6) as archive:
            for file in sorted(dist.rglob("*")):
                if file.is_file():
                    archive.write(file, archive_root / "site" / file.relative_to(dist))
            for file in sorted((ROOT / "scripts" / "website-package").iterdir()):
                if file.is_file():
                    archive.write(file, archive_root / file.name)
            archive.writestr(str(archive_root / "打开 VOSS.html"), offline)
            for file, relative in licenses:
                archive.write(file, archive_root / "licenses" / relative)
        path.chmod(0o644)
        path.replace(output)
    finally:
        path.unlink(missing_ok=True)
    print(output)
    if args.offline_html:
        args.offline_html.write_text(offline, encoding="utf-8")
        print(args.offline_html.resolve())


if __name__ == "__main__":
    main()
