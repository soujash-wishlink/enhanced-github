# PR Lines Viewed

Chrome extension that shows how many added and deleted lines you have reviewed on a GitHub pull request, based on files marked **Viewed**.

`1 / 18 viewed   +17 / 345  −3 / 227  3%`

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. Open the **Files changed** tab of any pull request.

Works with GitHub's new pull request layout only.

## Test

```bash
node test.js
```
