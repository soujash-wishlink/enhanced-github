# Review required

Ideas to try one by one. After trying one, move its line to [accepted](accepted.md) or [rejected](rejected.md) with the reason.

## Moving around

- **Find usages:** `Shift`+click a name to list where the PR uses it, then click one to jump.
- **Function name on top:** keep the name of the function you are scrolling through visible.
- **Next unviewed file:** one key marks the file Viewed and moves to the next unviewed one.
- **Next open comment:** one key jumps between unresolved comments.
- **Next change:** one key jumps to the next changed block, skipping unchanged lines.
- **Keyboard review:** move between files, mark Viewed and comment without the mouse.
- **Continue where I left:** reopen a PR at the line where you stopped.
- **Jump to test:** open the test file of the current file, and back.
- **Quick file search:** type part of a file name to jump to it in the PR.
- **Jump history:** list the last places you jumped to and pick one.
- **Bookmarks:** pin a line and return to it with one key.

## Reading less

- **Moved code:** dim lines that only moved from one place to another.
- **Small-change files:** one button marks files Viewed when only imports or spacing changed.
- **Generated files:** one button marks lock files, snapshots and generated code Viewed.
- **Renames only:** dim lines where only a name changed, the same way everywhere.
- **Fold imports:** collapse import blocks in every file.
- **Fold viewed functions:** mark one function as read and collapse it, not the whole file.
- **Hide comment changes:** dim lines where only a comment changed.
- **Changed since my review:** show only the lines that changed after your last review.

## Understanding the code

- **Highlight same name:** click a name to light up every other place it appears.
- **Whole function:** expand the full function around a change with one click.
- **Matching brackets:** highlight the opening and closing bracket of a block.
- **Implementations:** from an interface, list the classes that implement it.
- **Hover on types in the popup:** click a type inside the hover popup to preview it too.
- **Usage count:** show how many times the PR uses a new function beside its name.
- **Why this line:** hover a removed line to see the commit that added it.
- **Reading order:** suggest a file order that starts with types and interfaces.

## Catching mistakes

- **Missing tests:** mark changed files that have no test change in the PR.
- **Unused new code:** mark new functions that nothing in the PR uses.
- **Left-over code:** mark debug prints, TODOs and commented-out code in added lines.
- **Possible secrets:** warn when an added line looks like a key or password.
- **Large functions:** mark functions that became very long in this PR.
- **Repeated code:** mark added blocks that appear more than once in the PR.
- **Team rules:** mark added lines that break rules your team writes down.
- **Risky files:** mark files such as migrations, payments and login so they get more care.

## Tracking progress

- **Progress in PR list:** show how much of each PR you have reviewed on the pull requests page.
- **Progress per folder:** show reviewed lines for each folder in the file tree.
- **Time left:** estimate the remaining time from your own reading speed.
- **Skipped files warning:** when approving, list the files you have not viewed.
- **Progress on tab:** show the reviewed percentage in the browser tab title.
- **Review history:** count the lines and PRs you reviewed each week.

## Comments

- **Private notes:** write a note on a line that only you see, then turn it into a comment later.
- **Saved replies:** insert a comment you write often with a short key.
- **Comment list:** show every comment in the PR in one list with its status.
- **Copy link to code:** copy a line with its file name and link, ready for chat.
- **My pending comments:** list comments you wrote but have not submitted.
