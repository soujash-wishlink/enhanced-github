import os
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

import open_pr

REPO = "me/app"


def run(folder, *args):
    command = ["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.com", *args]
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout.strip()


class OpenPrTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name).resolve()
        open_pr.HOME = home
        open_pr.COPIES = home / "Documents/enhanced-github"
        open_pr.DELETED = open_pr.COPIES / ".deleted"
        self.server = home / ".server/me/app"
        self.server.mkdir(parents=True)
        run(self.server, "init", "-q")
        (self.server / ".gitignore").write_text("node_modules\n.env\n")
        self.commits = [self.commit(str(i)) for i in range(2)]
        for number in range(1, 9):
            run(self.server, "update-ref", f"refs/pull/{number}/head", self.commits[0])
        self.clone = home / "code/app"
        subprocess.run(["git", "clone", "-q", str(self.server), str(self.clone)], check=True)
        (self.clone / "a.txt").write_text("unfinished")

    def commit(self, text):
        (self.server / "a.txt").write_text(text)
        run(self.server, "add", ".")
        run(self.server, "commit", "-qm", text)
        return run(self.server, "rev-parse", "HEAD")

    def open(self, number, commit=0):
        return open_pr.prepare_copy(*open_pr.find_clone(REPO, None), REPO, number, self.commits[commit])

    def age(self, copy, days=8):
        then = time.time() - days * 24 * 60 * 60
        os.utime(open_pr.marker_of(copy), (then, then))

    def test_copy_is_apart_and_leaves_the_clone_alone(self):
        before = run(self.clone, "status", "--porcelain", "-b")
        copy, is_current = self.open(1)
        self.assertEqual((copy, is_current), (open_pr.COPIES / "me/app/pr-1", True))
        self.assertEqual((copy / "a.txt").read_text(), "0")
        self.assertEqual(self.open(1, commit=1), (copy, True))
        (copy / "a.txt").write_text("mine")
        self.assertEqual(self.open(1), (copy, False))
        self.assertEqual((copy / "a.txt").read_text(), "mine")
        self.assertEqual(run(self.clone, "status", "--porcelain", "-b"), before)
        self.assertEqual(open_pr.find_clone(REPO, None)[0], self.clone)

    def test_clean_deletes_only_old_copies_without_own_work(self):
        copies = {number: self.open(number)[0] for number in range(1, 9)}
        (copies[1] / "node_modules/x").mkdir(parents=True)
        (copies[2] / "a.txt").write_text("changed")
        (copies[3] / "new.txt").write_text("new")
        (copies[4] / ".env").write_text("ignored, but not rebuilt by a tool")
        run(copies[5], "commit", "-q", "--allow-empty", "-m", "mine")
        run(copies[6], "commit", "-q", "--allow-empty", "-m", "mine")
        run(copies[6], "checkout", "-q", "--detach", self.commits[0])
        run(copies[7], "checkout", "-qb", "mine")
        for number in range(1, 8):
            self.age(copies[number])
        self.age(copies[8], days=6)
        by_hand = open_pr.COPIES / "me/app/pr-99"
        by_hand.mkdir()
        run(self.clone, "worktree", "add", "-q", "--detach", str(open_pr.COPIES / "me/app/pr-98"))
        open_pr.clean()
        left = sorted(path.name for path in (open_pr.COPIES / "me/app").iterdir())
        self.assertEqual(left, ["pr-2", "pr-3", "pr-4", "pr-5", "pr-6", "pr-7", "pr-8", "pr-98", "pr-99"])
        self.assertFalse(open_pr.DELETED.exists())
        self.assertNotIn("/pr-1\n", run(self.clone, "worktree", "list", "--porcelain") + "\n")
        self.assertEqual((self.clone / "a.txt").read_text(), "unfinished")
        self.assertEqual(self.open(1), (copies[1], True))

    def test_opening_again_restarts_the_seven_days(self):
        copy = self.open(1)[0]
        self.age(copy)
        self.open(1)
        open_pr.clean()
        self.assertTrue(copy.exists())


if __name__ == "__main__":
    unittest.main()
