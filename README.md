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

Tick the box beside a folder in the file tree to mark every file in it **Viewed**, including files in its subfolders. Clear the box to undo. The page reloads after saving.

Move the mouse over a line and click **↗** at its right end to open that line in your local editor: VS Code, Cursor, Zed, IntelliJ IDEA or PyCharm. The first click asks for the editor and the folder of the repo on your computer. Shift+click **↗** to change them. Check out the PR branch so that the lines match.

## Test

```bash
node test.js
```

## Ideas

New ideas start in [review required](ideas/review-required.md), then move to [accepted](ideas/accepted.md) or [rejected](ideas/rejected.md).
