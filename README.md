# Enhanced GitHub

Chrome extension that shows how many added and deleted lines you have reviewed on a GitHub pull request, based on files marked **Viewed**.

`◔ 17 / 345   ◔ 3 / 227   ◔ 3%   ◔ 1 / 18 viewed`

Cmd+click (Ctrl+click on Windows and Linux) a name in the diff to open its definition. Local variables, parameters and class fields (`this.name`, `self.name`) scroll to where they are set. For a method like `this.storage.read()`, the type of `storage` decides which `read` opens. An import path opens that file. If the definition is in the diff, the page scrolls to it, and **Back** (Ctrl and minus on a Mac) returns you to where you clicked. Ctrl, Shift and minus on a Mac goes forward again. If it is elsewhere in a changed file, that file opens on the PR branch. Otherwise it looks on the main branch, opening the file when there is one match and a search page when there are several, and tells you if the name is not defined in the repository.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. Open the **Files changed** tab of any pull request.

Works with GitHub's new pull request layout only.

Rest the mouse on a name to see its inputs and output in a popup.

Tick the box beside a file or folder in the file tree to mark it **Viewed**. A folder includes the files in its subfolders, but not the files that a filter hides. Clear the box to undo. A folder that is only partly viewed shows `-`, and its box cannot be clicked. The page updates in place. Viewed files and finished folders turn grey, and each folder shows how many of its files are viewed, such as `3/5`, with a small ring that fills up.

A migration file has a **⚠** beside it in the file tree and in the bar above its code, because it changes the database. Rest the mouse on it to see why.

Move the mouse over a line and click **↗** at its right end to open that line in your local editor: VS Code, Cursor, Zed, IntelliJ IDEA or PyCharm. Shift+click **↗** to change the editor or the repo folder.

On a repository's pull requests page, the sidebar links **Pull requests**, **Authored by me**, **Assigned to me**, **Involves me** and **Review requests** show how many open PRs each one has.

### Open the PR's code automatically

Run this in this folder on macOS or Linux, then reload the extension. Run it again after you update the extension:

```bash
python3 helper/install.py
```

On a Mac, click **Allow** when **Enhanced GitHub Helper** asks for access to your Documents folder.

**↗** then finds your clone and puts the PR's code in its own folder, such as `Documents/enhanced-github/owner/my-repo/pr-123`. Your clone's branch and unfinished work stay as they are. VS Code and Cursor open that folder at the line. The other editors open only the file. A PR folder with your own changes is never updated. Each click also deletes PR folders that you did not open from GitHub for 7 days, with their `node_modules`. It keeps a folder that has your changes, new files or commits. To remove the helper, run `python3 helper/install.py --remove`.

Without the helper, **↗** opens the file in your own clone, so check out the PR branch first.

## Test

```bash
node test.js
python3 helper/test_open_pr.py
```

## Ideas

New ideas start in [review required](ideas/review-required.md), then move to [accepted](ideas/accepted.md) or [rejected](ideas/rejected.md).
