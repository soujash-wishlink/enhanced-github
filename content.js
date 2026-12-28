const PR_CHANGES = /^\/[^/]+\/[^/]+\/pull\/\d+\/(files|changes)/;
const VIEWED_LABEL = /^([\d,]+) of [\d,]+ files? viewed$/;
const MAX_ATTEMPTS = 6;
const PARALLEL_SAVES = 5;
const TEST_FILE = new RegExp(
  [
    "(^|/)(tests?|__tests__|__snapshots__|specs?|e2e|androidTest)/",
    "(^|/)(test_[^/]*|tests|conftest)\\.py$",
    "[._-](test|spec)s?\\.[^/]+$",
    "Tests?\\.(java|kt|swift)$",
  ].join("|"),
);

const isTestFile = (path) => TEST_FILE.test(path);

function summarize(files) {
  const viewed = files.filter((f) => f.markedAsViewed);
  const sum = (list, field) => list.reduce((total, f) => total + f[field], 0);
  return {
    viewedFiles: viewed.length,
    added: { viewed: sum(viewed, "linesAdded"), total: sum(files, "linesAdded") },
    deleted: { viewed: sum(viewed, "linesDeleted"), total: sum(files, "linesDeleted") },
  };
}

function format({ added, deleted }) {
  const ratio = ({ viewed, total }) => `${viewed.toLocaleString()} / ${total.toLocaleString()}`;
  const total = added.total + deleted.total;
  const percent = total ? Math.floor(((added.viewed + deleted.viewed) / total) * 100) : 100;
  return { added: `+${ratio(added)}`, deleted: `−${ratio(deleted)}`, percent: `${percent}%` };
}

function findCounter() {
  const labels = [...document.querySelectorAll(".sr-only")].filter((el) =>
    VIEWED_LABEL.test(el.textContent.trim()),
  );
  const label = labels.find((el) => el.getClientRects().length) ?? labels[0];
  if (!label) return null;
  const viewedFiles = Number(label.textContent.trim().match(VIEWED_LABEL)[1].replaceAll(",", ""));
  return { element: label.parentElement, viewedFiles };
}

async function fetchFiles(path) {
  const response = await fetch(path, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
  const { payload } = await response.json();
  return Object.values(payload).find((route) => route?.diffSummaries).diffSummaries;
}

async function saveViewed(file, viewed) {
  const pullRequest = location.pathname.match(/^\/[^/]+\/[^/]+\/pull\/\d+/)[0];
  const response = await fetch(`${pullRequest}/file_review`, {
    method: viewed ? "POST" : "DELETE",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "github-verified-fetch": "true",
      "x-requested-with": "XMLHttpRequest",
    },
    body: JSON.stringify({ path: file.path, ...(viewed ? { viewed: "viewed" } : { _method: "delete" }) }),
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
}

async function saveAll(files, viewed) {
  let failed = 0;
  for (let i = 0; i < files.length; i += PARALLEL_SAVES) {
    const batch = files.slice(i, i + PARALLEL_SAVES).map((file) => saveViewed(file, viewed));
    failed += (await Promise.allSettled(batch)).filter((r) => r.status === "rejected").length;
  }
  return failed;
}

function start() {
  const badge = document.createElement("span");
  badge.id = "pr-lines-viewed-count";
  let current = null;

  const show = (parts) =>
    badge.replaceChildren(
      ...Object.entries(parts).map(([name, text]) => {
        const part = document.createElement("span");
        part.className = name;
        part.textContent = text;
        return part;
      }),
    );

  function addButton(label, files, viewed, question) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = files.length === 0;
    button.addEventListener("click", async () => {
      if (question && !confirm(question)) return;
      badge.querySelectorAll("button").forEach((b) => (b.disabled = true));
      button.textContent = "Saving…";
      const failed = await saveAll(files, viewed);
      if (failed) alert(`${failed} of ${files.length} files could not be saved.`);
      location.reload();
    });
    badge.append(button);
  }

  function render(files, summary) {
    show(format(summary));
    const viewed = files.filter((f) => f.markedAsViewed);
    const tests = files.filter((f) => !f.markedAsViewed && isTestFile(f.path));
    addButton(`Mark tests viewed (${tests.length})`, tests, true);
    addButton("Unview all", viewed, false, `Mark all ${viewed.length} viewed files as not viewed?`);
  }

  async function refresh(key, path, expected) {
    // GitHub updates its counter before the server saves, so retry until both agree.
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const files = await fetchFiles(path).catch(() => null);
      const summary = files && summarize(files);
      if (key !== current) return;
      if (summary?.viewedFiles === expected) return render(files, summary);
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      if (key !== current) return;
    }
    show({ error: "Line count unavailable, reload page" });
  }

  setInterval(() => {
    const path = location.pathname;
    const counter = PR_CHANGES.test(path) ? findCounter() : null;
    if (!counter) {
      current = null;
      badge.remove();
      badge.replaceChildren();
      return;
    }
    if (counter.element.nextElementSibling !== badge) counter.element.after(badge);
    const key = `${path}#${counter.viewedFiles}`;
    if (key === current) return;
    current = key;
    refresh(key, path, counter.viewedFiles);
  }, 500);
}

if (typeof document !== "undefined") start();
else module.exports = { summarize, format, isTestFile };
