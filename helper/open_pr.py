#!/usr/bin/env python3
"""Chrome starts this to open a PR's code in its own folder, without touching the user's clone."""
import fcntl
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path

HOME = Path.home()
COPIES = HOME / "Documents/enhanced-github"
DELETED = COPIES / ".deleted"
MARKER = "enhanced-github-commit"
KEEP_SECONDS = 7 * 24 * 60 * 60
# Ignored files that tools make again. Any other ignored file, such as .env, can be the user's work.
REBUILT = {
    "node_modules", ".expo", ".next", ".turbo", ".cache", "dist", "build", "coverage", "Pods", ".gradle", ".venv",
    "venv", "__pycache__", ".pytest_cache", ".DS_Store",
}
SEARCH_DEPTH = 5
SKIPPED = {"Library", "Applications", "Pictures", "Movies", "Music", "Public", "node_modules"}
# macOS asks for permission to read these, so look in them last.
SEARCH_LAST = {"Desktop", "Downloads"}
EDITORS = {
    "vscode": ("code", "Visual Studio Code.app"),
    "cursor": ("cursor", "Cursor.app"),
}
BLOCKED = (
    "macOS blocks the helper from your files. In System Settings, open Privacy & Security, then Files and Folders, "
    "and turn on Documents for Enhanced GitHub Helper"
    if sys.platform == "darwin"
    else "The helper has no permission to read your repo folder"
)
ENV = {
    **os.environ,
    "PATH": os.pathsep.join([os.environ.get("PATH", ""), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]),
    "GIT_TERMINAL_PROMPT": "0",
}


class HelperError(Exception):
    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


def git(folder, *args, check=True):
    # Hooks are off because a PR can bring its own, and nobody has reviewed them yet.
    command = ["git", "-C", str(folder), "-c", "core.hooksPath=/dev/null", *args]
    result = subprocess.run(command, env=ENV, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=280)
    if check and result.returncode:
        lines = result.stderr.strip().splitlines() or ["git failed"]
        raise HelperError(next((line for line in lines if line.startswith(("fatal:", "error:"))), lines[-1]))
    return result.stdout.strip() if check else result.returncode == 0


def find_remote(folder, repo):
    config = subprocess.run(
        ["git", "-C", str(folder), "config", "--get-regexp", r"^remote\..*\.url$"],
        env=ENV, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30,
    )
    for line in config.stdout.splitlines():
        key, _, url = line.partition(" ")
        if re.search(rf"[:/]{re.escape(repo)}(?:\.git)?/?$", url, re.IGNORECASE):
            return key[len("remote."):-len(".url")]
    return None


def clones_below(root, depth, blocked):
    try:
        entries = [e for e in os.scandir(root) if e.is_dir(follow_symlinks=False)]
    except PermissionError:
        blocked.append(root)
        return
    except OSError:
        return
    if any(e.name == ".git" for e in entries):
        yield Path(root)
        return
    if depth == 0:
        return
    for entry in entries:
        if entry.name.startswith(".") or entry.name in SKIPPED or Path(entry.path) == COPIES:
            continue
        if root == HOME and entry.name in SEARCH_LAST:
            continue
        yield from clones_below(Path(entry.path), depth - 1, blocked)


def find_clone(repo, folder):
    if folder:
        clone = Path(folder)
        if not (clone / ".git").exists():
            raise HelperError(f"{folder} is not a git repo", "folder")
        remote = find_remote(clone, repo)
        if not remote and git(clone, "remote", "get-url", "origin", check=False):
            # A renamed repo keeps its old address here. The commit check still catches a wrong folder.
            remote = "origin"
        if not remote:
            raise HelperError(f"{folder} is not a clone of {repo}", "folder")
        return clone, remote
    blocked = []
    for root in [HOME, *(HOME / name for name in sorted(SEARCH_LAST))]:
        found = [(clone, find_remote(clone, repo)) for clone in clones_below(root, SEARCH_DEPTH, blocked)]
        found = [(clone, remote) for clone, remote in found if remote]
        if found:
            return max(found, key=lambda item: (item[0] / ".git").stat().st_mtime)
    if any(folder.parent == HOME for folder in blocked):
        raise HelperError(BLOCKED)
    raise HelperError(f"No clone of {repo} found", "folder")


def fetch_commit(clone, remote, number, commit):
    def exists():
        return git(clone, "cat-file", "-e", f"{commit}^{{commit}}", check=False)

    # GitHub keeps refs/pull after a merge. The commit itself covers a branch that was rewritten.
    for ref in (f"refs/pull/{number}/head", commit):
        if exists():
            return
        git(clone, "fetch", "--no-tags", "--no-write-fetch-head", remote, ref)
    if not exists():
        raise HelperError("GitHub did not return this PR's code")


@contextmanager
def locked(folder):
    git_folder = Path(git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    with open(git_folder / "enhanced-github.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield git_folder


def marker_of(copy):
    """The file that holds the commit this helper put in the copy. Its time is when the copy was last opened."""
    return Path(git(copy, "rev-parse", "--absolute-git-dir")) / MARKER


def is_as_left(copy, marker):
    """True when the copy is on the commit that this helper put there."""
    if not marker.exists() or git(copy, "symbolic-ref", "-q", "HEAD", check=False):
        return False
    return marker.read_text() == git(copy, "rev-parse", "HEAD")


def prepare_copy(clone, remote, repo, number, commit):
    """Return the PR's folder, and whether it holds the wanted commit."""
    copy = COPIES / repo / f"pr-{number}"
    with locked(clone):
        if not (copy / ".git").exists():
            fetch_commit(clone, remote, number, commit)
            git(clone, "worktree", "add", "--force", "--detach", str(copy), commit)
            marker_of(copy).write_text(commit)
        marker = marker_of(copy)
        if marker.exists():
            os.utime(marker)
        head = git(copy, "rev-parse", "HEAD")
        if head != commit:
            # Move the copy only when it is as this helper left it, so that the user's own work stays.
            if not is_as_left(copy, marker) or git(copy, "status", "--porcelain", "--untracked-files=no"):
                return copy, False
            fetch_commit(clone, remote, number, commit)
            git(copy, "checkout", "--detach", commit)
            marker.write_text(commit)
    return copy, True


def has_own_work(copy, marker):
    if not is_as_left(copy, marker) or (marker.parent / "locked").exists():
        return True
    # This helper only checks out commits. Any other step, such as a commit or a rebase, was the user's.
    steps = git(copy, "log", "-g", "--format=%gs", "HEAD").splitlines()
    if any(step and not step.startswith("checkout:") for step in steps):
        return True
    status = git(copy, "status", "--porcelain", "-z", "--untracked-files=normal", "--ignored")
    for entry in filter(None, status.split("\0")):
        if not entry.startswith("!! ") or Path(entry[3:]).name not in REBUILT:
            return True
    return False


def clean():
    """Delete copies that were not opened for a while and hold none of the user's work."""
    for copy in COPIES.glob("*/*/pr-*"):
        try:
            # Only a copy has a .git file. Without it, git would answer for a repo in a parent folder.
            if copy.is_symlink() or not (copy / ".git").is_file():
                continue
            marker = marker_of(copy)
            with locked(copy) as git_folder:
                if not marker.exists() or time.time() - marker.stat().st_mtime < KEEP_SECONDS:
                    continue
                if has_own_work(copy, marker):
                    continue
                # Move first, so that a stop halfway never leaves a broken copy behind.
                DELETED.mkdir(exist_ok=True)
                copy.rename(DELETED / f"{copy.name}-{time.time_ns()}")
                subprocess.run(
                    ["git", "--git-dir", str(git_folder), "worktree", "remove", "--force", str(copy)],
                    env=ENV, stdin=subprocess.DEVNULL, capture_output=True, timeout=30,
                )
        except (HelperError, OSError, subprocess.TimeoutExpired):
            continue
    shutil.rmtree(DELETED, ignore_errors=True)


def open_editor(editor, folder, file, line):
    if editor not in EDITORS:
        return False
    command, app = EDITORS[editor]
    bundled = [root / app / "Contents/Resources/app/bin" / command for root in (Path("/Applications"), HOME / "Applications")]
    program = next((str(path) for path in bundled if path.exists()), None) or shutil.which(command, path=ENV["PATH"])
    if not program:
        return False
    # Chrome stops this helper's process group after the reply, so the editor needs its own.
    result = subprocess.run(
        [program, str(folder), "--goto", f"{file}:{line}"], env=ENV, start_new_session=True, timeout=60,
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    return result.returncode == 0


def handle(request):
    if request.get("type") == "ping":
        return {"ok": True}
    if request.get("type") == "clean":
        clean()
        return {"ok": True}
    repo, number, commit = str(request["repo"]), int(request["number"]), str(request["commit"])
    if not re.fullmatch(r"[\w-][\w.-]*/[\w.-]*[\w-][\w.-]*", repo) or not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise HelperError("Unexpected request")
    clone, remote = find_clone(repo, request.get("folder"))
    copy, is_current = prepare_copy(clone, remote, repo, number, commit)
    file = (copy / request["path"]).resolve()
    if copy.resolve() not in file.parents:
        raise HelperError("Unexpected file path")
    opened = open_editor(request.get("editor"), copy, file, int(request["line"]))
    return {"ok": True, "folder": str(copy), "isCurrent": is_current, "opened": opened}


def main():
    size = struct.unpack("=I", sys.stdin.buffer.read(4))[0]
    try:
        reply = handle(json.loads(sys.stdin.buffer.read(size)))
    except HelperError as error:
        reply = {"error": str(error), "code": error.code}
    except PermissionError:
        reply = {"error": BLOCKED}
    except subprocess.TimeoutExpired:
        reply = {"error": "This took too long, try again"}
    except Exception as error:
        reply = {"error": f"{type(error).__name__}: {error}"}
    data = json.dumps(reply).encode()
    sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
