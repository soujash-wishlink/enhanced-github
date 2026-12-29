#!/usr/bin/env python3
"""Let Chrome start open_pr.py for this extension. Add --remove to undo."""
import hashlib
import json
import sys
from pathlib import Path

NAME = "com.enhanced_github.open_pr"
HOSTS = {
    "darwin": "Library/Application Support/Google/Chrome/NativeMessagingHosts",
    "linux": ".config/google-chrome/NativeMessagingHosts",
}


def extension_id(folder):
    # Chrome makes the ID of an unpacked extension from its folder path.
    digest = hashlib.sha256(str(folder).encode()).hexdigest()[:32]
    return "".join(chr(ord("a") + int(char, 16)) for char in digest)


def main():
    if sys.platform not in HOSTS:
        sys.exit("The helper works on macOS and Linux only.")
    helper = Path(__file__).resolve().parent
    target = Path.home() / HOSTS[sys.platform] / f"{NAME}.json"
    if "--remove" in sys.argv:
        target.unlink(missing_ok=True)
        return print("Removed.")
    host = helper / "open_pr.py"
    host.chmod(0o755)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({
        "name": NAME,
        "description": "Opens a pull request's code in its own folder",
        "path": str(host),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{extension_id(helper.parent)}/"],
    }, indent=2))
    print(f"Installed for the extension in {helper.parent}. Now reload it in chrome://extensions.")


if __name__ == "__main__":
    main()
