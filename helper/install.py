#!/usr/bin/env python3
"""Let Chrome start open_pr.py for this extension. Add --remove to undo."""
import hashlib
import json
import plistlib
import shutil
import subprocess
import sys
from pathlib import Path

NAME = "com.enhanced_github.open_pr"
APP_NAME = "Enhanced GitHub Helper"
IS_MAC = sys.platform == "darwin"
HOSTS = {
    "darwin": "Library/Application Support/Google/Chrome/NativeMessagingHosts",
    "linux": ".config/google-chrome/NativeMessagingHosts",
}
SOURCE = Path(__file__).resolve().parent
# Outside Documents, because macOS blocks a program there before it can ask for access.
INSTALLED = Path.home() / ("Library/Application Support" if IS_MAC else ".local/share") / APP_NAME


def extension_id(folder):
    # Chrome makes the ID of an unpacked extension from its folder path.
    digest = hashlib.sha256(str(folder).encode()).hexdigest()[:32]
    return "".join(chr(ord("a") + int(char, 16)) for char in digest)


def build_app(script):
    app = INSTALLED / f"{APP_NAME}.app"
    program = app / "Contents/MacOS/helper"
    info = {
        "CFBundleExecutable": program.name,
        "CFBundleIdentifier": NAME,
        "CFBundleName": APP_NAME,
        "CFBundlePackageType": "APPL",
        "LSUIElement": True,
        **{
            f"NS{folder}FolderUsageDescription": "This finds your repo and puts the pull request's code beside it."
            for folder in ("Documents", "Desktop", "Downloads")
        },
    }
    # A new build makes macOS ask for access again, so build only after a change.
    build = hashlib.sha256((SOURCE / "launcher.c").read_bytes() + plistlib.dumps(info) + str(script).encode()).hexdigest()
    build_file = INSTALLED / "build"
    if program.exists() and build_file.exists() and build_file.read_text() == build:
        return program
    shutil.rmtree(app, ignore_errors=True)
    program.parent.mkdir(parents=True)
    (app / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
    define = f'-DSCRIPT="{script}"'
    subprocess.run(["/usr/bin/clang", "-O2", "-Wall", define, "-o", str(program), str(SOURCE / "launcher.c")], check=True)
    subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", str(app)], check=True)
    build_file.write_text(build)
    return program


def main():
    if sys.platform not in HOSTS:
        sys.exit("The helper works on macOS and Linux only.")
    target = Path.home() / HOSTS[sys.platform] / f"{NAME}.json"
    if "--remove" in sys.argv:
        target.unlink(missing_ok=True)
        shutil.rmtree(INSTALLED, ignore_errors=True)
        return print("Removed.")
    INSTALLED.mkdir(parents=True, exist_ok=True)
    script = INSTALLED / "open_pr.py"
    shutil.copyfile(SOURCE / "open_pr.py", script)
    script.chmod(0o755)
    program = build_app(script) if IS_MAC else script
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({
        "name": NAME,
        "description": "Opens a pull request's code in its own folder",
        "path": str(program),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{extension_id(SOURCE.parent)}/"],
    }, indent=2))
    print(f"Installed for the extension in {SOURCE.parent}. Now reload it in chrome://extensions.")


if __name__ == "__main__":
    main()
