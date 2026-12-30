const PR_CHANGES = /^\/[^/]+\/[^/]+\/pull\/\d+\/(files|changes)/;
const PR_LIST = /^(\/[^/]+\/[^/]+\/pulls)(?:\/|$)/;
const SIDEBAR_FILTERS = {
  "Pull requests": "is:pr",
  "Authored by me": "author:@me",
  "Assigned to me": "assignee:@me",
  "Involves me": "involves:@me",
  "Review requests": "review-requested:@me",
};
const VIEWED_LABEL = /^([\d,]+) of [\d,]+ files? viewed$/;
const MAX_ATTEMPTS = 6;
const PARALLEL_SAVES = 5;
const PARALLEL_LOOKUPS = 10;
const PREVIEW_LINES = 20;
const HOVER_DELAY = 500;
const CODE = "\\.([cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|cs|php|dart|scala|exs?|vue|svelte)(\\.snap)?$";
const TEST_FILE = new RegExp(
  [
    "(^|/)(tests?|__tests__|__snapshots__|e2e|androidTest)/",
    `(^|/)specs?/.*${CODE}`,
    "(^|/)(test_[^/]*|tests|conftest)\\.py$",
    `[._-](test|spec)s?${CODE}`,
    "Tests?\\.(java|kt|swift)$",
  ].join("|"),
);

const isTestFile = (path) => TEST_FILE.test(path);

const MIGRATION_FILE = /(^|\/)migrations\/(.+\/)?(?!__init__\.py$)[^/]+\.(py|sql|[jt]s)$/;

const isMigrationFile = (path) => MIGRATION_FILE.test(path);

// Maps each file path to its file, and each folder path to every file under it.
function groupByPath(files) {
  const groups = new Map();
  for (const file of files) {
    for (let path = file.path; path; path = path.slice(0, Math.max(path.lastIndexOf("/"), 0))) {
      if (!groups.has(path)) groups.set(path, []);
      groups.get(path).push(file);
    }
  }
  return groups;
}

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
  const fraction = ({ viewed, total }) => (total ? viewed / total : 1);
  const ratio = ({ viewed, total }) => `${viewed.toLocaleString()} / ${total.toLocaleString()}`;
  const overall = fraction({
    viewed: added.viewed + deleted.viewed,
    total: added.total + deleted.total,
  });
  return {
    added: { text: ratio(added), fraction: fraction(added), title: "Added lines reviewed" },
    deleted: { text: ratio(deleted), fraction: fraction(deleted), title: "Deleted lines reviewed" },
    overall: { text: `${Math.floor(overall * 100)}%`, fraction: overall, title: "All changed lines reviewed" },
  };
}

function createRing(fraction) {
  const ring = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  ring.setAttribute("width", 16);
  ring.setAttribute("height", 16);
  ring.setAttribute("aria-hidden", "true");
  for (const [name, filled] of [["track", 1], ["progress", fraction]]) {
    if (!filled) continue;
    const circle = document.createElementNS(ring.namespaceURI, "circle");
    circle.setAttribute("class", name);
    circle.setAttribute("cx", 8);
    circle.setAttribute("cy", 8);
    circle.setAttribute("r", 6);
    circle.setAttribute("pathLength", 100);
    circle.setAttribute("stroke-dasharray", `${filled * 100} 100`);
    ring.append(circle);
  }
  return ring;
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

async function fetchPayload(path) {
  const response = await fetch(path, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
  return (await response.json()).payload;
}

async function fetchChanges(path) {
  return Object.values(await fetchPayload(path)).find((route) => route?.diffSummaries);
}

const fetchFiles = async (path) => (await fetchChanges(path)).diffSummaries;

async function saveViewed(path, file, viewed) {
  const pullRequest = path.match(/^\/[^/]+\/[^/]+\/pull\/\d+/)[0];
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

async function saveAll(path, files, viewed) {
  const failed = [];
  for (let i = 0; i < files.length; i += PARALLEL_SAVES) {
    const batch = files.slice(i, i + PARALLEL_SAVES);
    const results = await Promise.allSettled(batch.map((file) => saveViewed(path, file, viewed)));
    failed.push(...batch.filter((_, j) => results[j].status === "rejected"));
  }
  return failed;
}

function wordAt(text, offset) {
  for (const match of text.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*/gu)) {
    if (offset >= match.index && offset <= match.index + match[0].length) return match[0];
  }
  return null;
}

const FUNCTION_HEADER = /^\s*(?:[\w@]+\s+)*(?:def|function|fun|func|fn|class)\b/;

const METHOD_HEADER =
  /^\s*(?:\}\s*)?(?!.*(?:=>|\b(?:if|for|while|switch|with)\s*\())(?:[\w$]+\s+)*[\w$]+\s*(?:<[^(]*>)?\(.*\).*\{\s*$/;

function bindingPatterns(name) {
  const n = `(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`;
  return [
    `^\\s*(?:[\\w$<>\\[\\]?]+\\s+)*${n}\\s*(?::[^=]+)?\\s:?=(?:\\s|$)`,
    `^\\s*(?:(?:const|let|var|val)\\s*)?[\\[({]?[\\w$\\s,:*]*${n}[\\w$\\s,:*]*[\\])}]?\\s:?=\\s`,
    `\\(${n}\\s*:=`,
    `\\bfor\\b.*${n}.*\\b(?:in|of)\\b`,
    `\\bas\\s+${n}`,
    `\\b(?:def|function|fun|func|fn)\\b.*[(,]\\s*\\*{0,2}${n}`,
    `(?:[(,]\\s*${n}[^()]*\\)[^=]*|${n}\\s*)=>`,
    `\\blambda\\b[^:]*${n}`,
  ].map((source) => new RegExp(source));
}

function findLocal(lines, clicked, name, isPython) {
  const patterns = bindingPatterns(name);
  if (isPython) patterns.push(new RegExp(`^\\s*\\*{0,2}${name}\\s*:\\s*\\S`));
  const parameter = new RegExp(`[(,]\\s*(?:\\w+\\s+)*${name.replaceAll("$", "\\$")}\\s*[?,):=]`);
  const binds = (line) =>
    patterns.some((pattern) => pattern.test(line)) || (METHOD_HEADER.test(line) && parameter.test(line));
  const indent = (line) => line.search(/\S/);
  let functionIndent = indent(lines[clicked]);
  let scope = Infinity;
  for (let i = clicked - 1; i >= 0; i--) {
    if (indent(lines[i]) < 0) continue;
    const isHeader = FUNCTION_HEADER.test(lines[i]) || METHOD_HEADER.test(lines[i]);
    const encloses = isHeader && indent(lines[i]) < functionIndent;
    if (isHeader && !encloses) continue;
    if (indent(lines[i]) <= scope && binds(lines[i])) return i;
    if (encloses) functionIndent = scope = indent(lines[i]);
  }
  return binds(lines[clicked]) ? clicked : -1;
}

function definitionSearchUrl(path, name) {
  const [, owner, repo] = path.split("/");
  const query = `repo:${owner}/${repo} symbol:/^${name.replaceAll("$", "\\$")}$/`;
  return `https://github.com/search?${new URLSearchParams({ type: "code", q: query })}`;
}

const language = (path) => {
  const extension = path.split(".").pop();
  return /^[cm]?[jt]sx?$/.test(extension) ? "js" : extension;
};

function filesToSearch(files, clicked) {
  const rank = (file) => (file === clicked ? 0 : isTestFile(file.path) ? 2 : 1);
  return files
    .filter((file) => !clicked || language(file.path) === language(clicked.path))
    .sort((a, b) => rank(a) - rank(b));
}

const requests = new Map();

function once(key, load) {
  if (!requests.has(key)) {
    const request = load();
    request.catch(() => requests.delete(key));
    requests.set(key, request);
  }
  return requests.get(key);
}

async function fetchSymbols(fileUrl) {
  const payload = await once(fileUrl, () => fetchPayload(fileUrl));
  return Object.values(payload).find((route) => route?.symbols)?.symbols.symbols ?? [];
}

function findSymbol(symbols, name, type) {
  if (!type) return symbols.find((s) => s.name === name);
  const isMember = (s) => s.fully_qualified_name?.split(/[^\w$]+/).slice(-2).join() === `${type},${name}`;
  return symbols.find(isMember) ?? symbols.find((s) => s.name === type);
}

function blobUrl(path, { pullRequest }, filePath) {
  const [, owner, repo] = path.split("/");
  const encoded = filePath.split("/").map(encodeURIComponent).join("/");
  return `/${owner}/${repo}/blob/${pullRequest.comparison.headOid}/${encoded}`;
}

async function findInRepo(path, changes, name, type) {
  const searchUrl = definitionSearchUrl(path, type || name);
  const payload = await once(searchUrl, () => fetchPayload(searchUrl));
  const results = Object.values(payload).find((route) => route?.results)?.results ?? [];
  const paths = [...new Set(results.map((result) => result.path))].slice(0, PARALLEL_LOOKUPS);
  const found = await Promise.all(
    paths.map(async (filePath) => {
      const symbols = await fetchSymbols(blobUrl(path, changes, filePath)).catch(() => []);
      return { filePath, symbol: findSymbol(symbols, name, type) };
    }),
  );
  const types = found.filter(({ symbol }) => symbol);
  const members = types.filter(({ symbol }) => symbol.name === name);
  const matches = members.length ? members : types;
  if (matches.length !== 1) return null;
  const [{ filePath, symbol }] = matches;
  return locate(path, changes, filePath, symbol.ident_utf16.start.line_number + 1);
}

function importAt(line, offset, isPython) {
  if (isPython) {
    const [, start, module] = line.match(/^(\s*(?:from|import)\s+)([\w.]+)/) ?? [];
    return module && offset >= start.length && offset <= start.length + module.length ? module : null;
  }
  for (const match of line.matchAll(/(["'`])([^"'`]+)\1/g)) {
    if (offset < match.index || offset > match.index + match[0].length) continue;
    const isImport = /\b(?:from|import|require)\s*\(?\s*$/.test(line.slice(0, match.index));
    return isImport || /^(?:\.{1,2}|[@~#])\//.test(match[2]) ? match[2] : null;
  }
  return null;
}

function submodule(line, name) {
  const [, module, first] = line.match(/^\s*from\s+([\w.]+)\s+import\s+\(?\s*(\w+)?/) ?? [];
  const child = name ?? first;
  return module && child ? `${module}${module.endsWith(".") ? "" : "."}${child}` : null;
}

function resolveImport(spec, from, paths, isPython) {
  const folders = from.split("/").slice(0, -1);
  let base = spec;
  const isRelative = spec.startsWith(".");
  if (isPython) {
    const dots = spec.match(/^\.*/)[0].length;
    const parents = isRelative ? folders.slice(0, folders.length - dots + 1) : [];
    base = [...parents, ...spec.slice(dots).split(".").filter(Boolean)].join("/");
  } else if (isRelative) {
    base = decodeURI(new URL(spec, `https://x/${from}`).pathname).replace(/^\/|\/$/g, "");
  }
  const isAlias = /^[@~#]\//.test(base);
  if (isAlias) base = base.slice(2);
  const anywhere = isAlias || base.includes("/") ? "(?:.*/)?" : "(?:src/)?";
  const suffix = isPython
    ? "(?:/__init__)?\\.pyi?"
    : "(?:(?:/index)?(?:\\.(?:web|native|ios|android|d))?\\.(?:[cm]?[jt]sx?|json|vue|svelte))?";
  const stem = (isPython ? base : base.replace(/\.[cm]?jsx?$/, "")).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${isRelative ? "" : anywhere}${stem}${suffix}$`);
  const shared = (path) => path.split("/").findIndex((part, i) => part !== folders[i]);
  const matches = paths.filter((path) => path === base || pattern.test(path));
  return matches.sort((a, b) => shared(b) - shared(a) || a.length - b.length)[0] ?? null;
}

function locate(path, { diffSummaries, diffContents, pullRequest }, filePath, line) {
  const url = `https://github.com${blobUrl(path, { pullRequest }, filePath)}#L${line}`;
  const file = diffSummaries.find((f) => f.path === filePath);
  if (!file) return { url, filePath, line };
  const lines = diffContents.find((diff) => diff.pathDigest === file.pathDigest)?.diffLines;
  const mayBeInDiff = !lines || lines.some((l) => l.right === line);
  return { url, filePath, line, diffId: `diff-${file.pathDigest}`, mayBeInDiff };
}

async function findImport(path, changes, specs, diffAnchor, isPython) {
  const [, owner, repo] = path.split("/");
  const listUrl = `/${owner}/${repo}/tree-list/${changes.pullRequest.comparison.headOid}`;
  const { paths } = await once(listUrl, async () => {
    const headers = { accept: "application/json", "x-requested-with": "XMLHttpRequest" };
    const response = await fetch(listUrl, { headers });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    return response.json();
  });
  const from = changes.diffSummaries.find((file) => `diff-${file.pathDigest}` === diffAnchor).path;
  for (const spec of specs.filter(Boolean)) {
    const filePath = resolveImport(spec, from, paths, isPython);
    if (filePath) return locate(path, changes, filePath, 1);
  }
  return null;
}

async function findInPullRequest(path, changes, name, type, diffAnchor) {
  const { diffSummaries } = changes;
  const clicked = diffSummaries.find((file) => `diff-${file.pathDigest}` === diffAnchor);
  const files = filesToSearch(diffSummaries, clicked);
  for (let i = 0; i < files.length; i += PARALLEL_LOOKUPS) {
    const matches = await Promise.all(
      files.slice(i, i + PARALLEL_LOOKUPS).map(async (file) => {
        const url = blobUrl(path, changes, file.path);
        const symbols = await fetchSymbols(url).catch(() => []);
        const symbol = findSymbol(symbols, name, type);
        if (!symbol) return null;
        return locate(path, changes, file.path, symbol.ident_utf16.start.line_number + 1);
      }),
    );
    const match = matches.find(Boolean);
    if (match) return match;
  }
  return null;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function expandFile(file) {
  const label = (button) =>
    button.ariaLabel ?? document.getElementById(button.getAttribute("aria-labelledby"))?.textContent;
  [...file.querySelectorAll("button")].find((button) => label(button) === "Expand file")?.click();
}

const OWN_INSTANCE = ["this", "self", "cls"];
const CLASS_HEADER = /^\s*(?:[\w@]+\s+)*class\b/;

function findMember(lines, clicked, name) {
  const indent = (line) => (/^\s*[){]/.test(line) ? -1 : line.search(/\S/));
  let outer = indent(lines[clicked]);
  let start = clicked;
  while (start >= 0 && !(CLASS_HEADER.test(lines[start]) && indent(lines[start]) < outer)) {
    if (indent(lines[start]) >= 0) outer = Math.min(outer, indent(lines[start]));
    start--;
  }
  if (start < 0) return -1;
  const classIndent = indent(lines[start]);
  let end = start + 1;
  while (end < lines.length && (indent(lines[end]) < 0 || indent(lines[end]) > classIndent)) end++;
  const body = lines.slice(start, end);
  const memberIndent = Math.min(...body.map(indent).filter((i) => i > classIndent));

  const n = `${name.replaceAll("$", "\\$")}(?![\\w$])`;
  const declared = new RegExp(`\\b(?:private|public|protected|readonly|val|var)\\s[^(=,:]*(?<![\\w$.])${n}\\s*[?!]?\\s*[:;=]`);
  const member = new RegExp(`^\\s*(?:\\w+\\s+)*${n}\\s*[?!]?\\s*[:;=(<]`);
  const assigned = new RegExp(`\\b(?:this|self|cls)\\.${n}\\s*(?::[^=]+)?=(?![=>])`);
  for (const matches of [
    (line) => declared.test(line),
    (line) => indent(line) === memberIndent && member.test(line),
    (line) => assigned.test(line),
  ]) {
    const found = body.findIndex(matches);
    if (found >= 0) return start + found;
  }
  return -1;
}

const TYPE_WRAPPERS = /\b(?:Optional|Union|None|Annotated|Final|ClassVar|Readonly|Partial|Required)\b/g;

function declaredType(line, name) {
  const n = `(?<![\\w$])${name.replaceAll("$", "\\$")}`;
  const annotation = line.match(new RegExp(`${n}\\s*[?!]?\\s*:\\s*([^,)=;{]*)`))?.[1];
  const annotated = annotation?.replace(TYPE_WRAPPERS, "").match(/(?<![\w$])[A-Z][\w$]*/)?.[0];
  return annotated ?? line.match(new RegExp(`${n}\\s*=\\s*(?:new\\s+)?(?:\\w+\\.)*([A-Z][\\w$]*)\\s*[(<]`))?.[1] ?? null;
}

function typeOf(lines, clicked, owner, isPython) {
  const [first, second, ...rest] = owner.split(".");
  if (!first || second === "" || rest.length) return null;
  if (second === undefined) {
    const line = findLocal(lines, clicked, first, isPython);
    if (line >= 0) return declaredType(lines[line], first);
    return /^[A-Z]/.test(first) ? first : null;
  }
  if (!OWN_INSTANCE.includes(first)) return null;
  const line = findMember(lines, clicked, second);
  if (line < 0) return null;
  const type = declaredType(lines[line], second);
  const source = lines[line].match(/=\s*([\w$]+)\s*;?\s*$/)?.[1];
  if (type || !source) return type;
  const sourceLine = findLocal(lines, line, source, isPython);
  return sourceLine < 0 ? null : declaredType(lines[sourceLine], source);
}

const jumps = [];
const undoneJumps = [];
const IS_MAC = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac");

function renderBackButton() {
  const existing = document.getElementById("pr-lines-viewed-back");
  if (!jumps.length) return existing?.remove();
  if (existing) return;
  const button = document.createElement("button");
  button.id = "pr-lines-viewed-back";
  button.type = "button";
  button.textContent = IS_MAC ? "← Back  ⌃ −" : "← Back";
  button.title = "Return to where you clicked";
  button.addEventListener("click", goBack);
  const badge = document.getElementById("pr-lines-viewed-count");
  const toolbarLeft = badge?.closest("section")?.querySelector(":scope > h2 + div");
  if (toolbarLeft) toolbarLeft.append(button);
  else badge?.before(button);
}

function clearJumps() {
  jumps.length = 0;
  undoneJumps.length = 0;
  renderBackButton();
}

function flash(row) {
  row.animate([{ backgroundColor: "rgba(210, 153, 34, 0.6)" }, {}], 2500);
}

function returnTo({ anchor, top }) {
  const row = document.querySelector(`[data-line-anchor="${anchor}"]`);
  if (!row) return document.getElementById(anchor.replace(/[LR]\d+$/, ""))?.scrollIntoView();
  window.scrollBy(0, row.getBoundingClientRect().top - top);
  flash(row);
}

function goBack() {
  const jump = jumps.pop();
  if (!jump) return;
  undoneJumps.push(jump);
  renderBackButton();
  returnTo(jump.from);
}

function goForward() {
  const jump = undoneJumps.pop();
  if (!jump) return;
  jumps.push(jump);
  renderBackButton();
  returnTo(jump.to);
}

function position(row) {
  return { anchor: row.dataset.lineAnchor, top: row.getBoundingClientRect().top };
}

function onJumpShortcut(event) {
  // Mac only: Ctrl and minus zooms out on Windows and Linux.
  if (!IS_MAC || event.code !== "Minus") return;
  if (!event.ctrlKey || event.metaKey || event.altKey) return;
  if (!(event.shiftKey ? undoneJumps : jumps).length) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.shiftKey) goForward();
  else goBack();
}

function jumpTo(row, origin) {
  row.scrollIntoView({ block: "center" });
  flash(row);
  if (row.dataset.lineAnchor === origin.anchor) return;
  jumps.push({ from: origin, to: position(row) });
  undoneJumps.length = 0;
  renderBackButton();
}

function textBefore(cell, caret) {
  const before = document.createRange();
  before.setStart(cell.querySelector("[data-diff-text-inner]"), 0);
  before.setEnd(caret.offsetNode, caret.offset);
  return before.toString();
}

function ownerOf(text) {
  // The dots of a spread, such as ...props, do not follow an owner.
  const match = text.replaceAll("...", " ").match(/([\p{L}\p{N}_$.]*)[?!]?\.\s*[\p{L}\p{N}_$]*$/u);
  return match && match[1];
}

function visibleLines(cell) {
  const side = cell.dataset.lineAnchor.replace(/\d+$/, "");
  const cells = [...document.querySelectorAll(`[data-line-anchor^="${side}"]`)].filter((c) =>
    c.querySelector("[data-diff-text-inner]"),
  );
  const lines = cells.map((c) => c.querySelector("[data-diff-text-inner]").textContent);
  return { cells, lines, clicked: cells.indexOf(cell) };
}

function findVisible({ lines, clicked }, { spec, owner, name, isPython }) {
  if (spec) return -1;
  if (OWN_INSTANCE.includes(owner)) return findMember(lines, clicked, name);
  return owner === null ? findLocal(lines, clicked, name, isPython) : -1;
}

async function showInDiff({ diffId, line, mayBeInDiff }, origin) {
  const findRow = () => document.querySelector(`[data-line-anchor="${diffId}R${line}"]`);
  let row = findRow();
  const file = document.getElementById(diffId);
  if (!row && file && mayBeInDiff) {
    const { scrollY } = window;
    expandFile(file);
    file.scrollIntoView();
    for (let i = 0; i < 20 && !row; i++) {
      await wait(100);
      row = findRow();
    }
    if (!row) window.scrollTo(0, scrollY);
  }
  if (!row) return false;
  jumpTo(row, origin);
  return true;
}

async function hasNoResults(searchUrl) {
  const payload = await once(searchUrl, () => fetchPayload(searchUrl));
  const search = Object.values(payload).find((route) => route?.result_count !== undefined);
  return search?.result_count === 0 && !search.errors?.length;
}

function showMessage(text, x, y, duration = 2500) {
  document.getElementById("pr-lines-viewed-message")?.remove();
  const message = document.createElement("div");
  message.id = "pr-lines-viewed-message";
  message.setAttribute("role", "status");
  message.textContent = text;
  message.style.left = `${Math.min(x, innerWidth - 340)}px`;
  message.style.top = `${Math.min(y + 14, innerHeight - 50)}px`;
  document.body.append(message);
  setTimeout(() => message.remove(), duration);
  return message;
}

const KEYWORDS = new Set(
  ("if else elif for while return const let var function class def import from export interface extends implements " +
    "new await async private public protected readonly static try except catch finally raise throw with as in is not " +
    "and or None True False null undefined true false this self cls super void").split(" "),
);

function readTarget(element, x, y) {
  const cell = element?.closest("[data-line-anchor]");
  if (!PR_CHANGES.test(location.pathname) || !cell || !element.closest("[data-diff-text-inner]")) return null;
  const caret = document.caretPositionFromPoint(x, y);
  if (caret?.offsetNode.nodeType !== Node.TEXT_NODE || !cell.contains(caret.offsetNode)) return null;
  const table = element.closest("[data-diff-anchor]");
  const isPython = table?.ariaLabel?.trim().endsWith(".py") ?? false;
  const before = textBefore(cell, caret);
  const line = cell.querySelector("[data-diff-text-inner]").textContent;
  const spec = importAt(line, before.length, isPython);
  const name = wordAt(caret.offsetNode.data, caret.offset);
  const owner = ownerOf(before);
  if (!spec && (!name || (owner === null && KEYWORDS.has(name)))) return null;
  return { cell, caret, before, line, spec, name, owner, isPython, diffAnchor: table?.dataset.diffAnchor };
}

async function findDefinition(path, { line, spec, name, owner, isPython, diffAnchor }, type) {
  const changes = await once(path, () => fetchChanges(path));
  const child = isPython ? submodule(line, spec ? null : name) : null;
  const file = spec || child ? await findImport(path, changes, [spec, child], diffAnchor, isPython) : null;
  if (spec || file) return file;
  const found = await findInPullRequest(path, changes, name, type, diffAnchor);
  return found ?? (type || owner === null ? findInRepo(path, changes, name, type) : null);
}

const ownerType = ({ lines, clicked }, { owner, isPython }) => owner && typeOf(lines, clicked, owner, isPython);

async function openDefinition(event) {
  hidePreview();
  if (!event.metaKey && !event.ctrlKey) return;
  const target = readTarget(event.target, event.clientX, event.clientY);
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  const path = location.pathname;
  const { cell, spec, name, owner } = target;
  const origin = position(cell);
  const visible = visibleLines(cell);
  const found = findVisible(visible, target);
  if (found >= 0) return jumpTo(visible.cells[found], origin);
  const type = ownerType(visible, target);
  // Chrome blocks new tabs about 5 seconds after a click, so slow lookups reserve one early.
  let tab = null;
  const reserveTab = setTimeout(() => (tab = window.open("about:blank", "_blank")), 3000);
  const definition = await findDefinition(path, target, type).catch(() => undefined);
  const shown = definition && (await showInDiff(definition, origin));
  const url = definition?.url ?? definitionSearchUrl(path, type || name || spec);
  const missing = spec ? !definition : definition === null && (await hasNoResults(url).catch(() => false));
  clearTimeout(reserveTab);
  let reason = owner === null ? "Not defined in this repo" : "Definition not found";
  if (spec) reason = definition === null ? "Not a file in this repo" : "Could not load, try again";
  if (missing) showMessage(`${spec ?? name}: ${reason}`, event.clientX, event.clientY);
  if (shown || missing) return tab?.close();
  if (tab) tab.location.href = url;
  else window.open(url, "_blank");
}

function snippet(lines, start) {
  const indent = (line) => line.search(/\S/);
  const base = indent(lines[start]);
  let end = start + 1;
  while (end < lines.length && end - start < PREVIEW_LINES) {
    const isClosing = indent(lines[end]) === base && /^\s*[)}\]]/.test(lines[end]);
    if (indent(lines[end]) >= 0 && indent(lines[end]) <= base && !isClosing) break;
    end++;
    if (isClosing && !/[:{(]\s*$/.test(lines[end - 1])) break;
  }
  const block = lines.slice(start, end);
  while (!block.at(-1).trim()) block.pop();
  const isCut = end - start === PREVIEW_LINES && end < lines.length;
  return block.map((line) => line.slice(Math.min(base, Math.max(indent(line), 0)))).join("\n") + (isCut ? "\n…" : "");
}

function signature(lines, start) {
  const text = lines.slice(start, start + 40).join("\n");
  // In Python, // divides. In JavaScript, # starts a private name.
  const isPython = /^\s*(?:async\s+)?(?:def|class)\b[^{]*$/.test(lines[start]);
  const comment = isPython ? /#.*/y : /\/\/.*|\/\*[^]*?\*\/|#\s.*/y;
  const continues = CLASS_HEADER.test(lines[start]) ? /[=|&,]\s*$/ : /[=|&]\s*$/;
  const isArrow = /^\s*(?:export\s+|default\s+)*(?:const|let|var)\b/.test(text);
  let depth = 0;
  let quote = null;
  let end = 0;
  for (; end < text.length; end++) {
    const char = text[end];
    comment.lastIndex = end;
    const skipped = quote ? null : text.match(comment)?.[0];
    if (skipped) end += skipped.length - 1;
    else if (quote) {
      if (char === quote) quote = null;
    } else if (/["'`]/.test(char)) quote = char;
    else if (/[)\]}]/.test(char)) {
      if (depth > 0) depth--;
      else if (text.slice(0, end).trim()) break;
    } else if (/[([]/.test(char)) depth++;
    else if (char === "{") {
      const isType = depth > 0 || /(?:[:=|&]|\b(?:const|let|var)|^)\s*$/.test(text.slice(0, end));
      if (!isType) break;
      depth++;
    } else if (depth === 0) {
      const restOfLine = text.slice(end + 1).split("\n")[0];
      if (char === ";" || (char === "\n" && !continues.test(text.slice(0, end)))) break;
      if (char === ":" && /^\s*(?:#.*)?$/.test(restOfLine)) break;
      if (isArrow && text.startsWith("=>", end)) break;
    }
  }
  const indent = text.search(/\S/);
  return text
    .slice(0, end)
    .replace(/,?\s*$/, "")
    .split("\n")
    .map((line) => line.slice(Math.min(indent, Math.max(line.search(/\S/), 0))))
    .join("\n")
    .replace(/^(?:(?:export|default|declare|abstract|public|static|override)\s+)+/, "")
    .replace(/^\s*(?:self|cls),?\n/m, "")
    .replace(/\((?:self|cls)\b(?:,\s*)?/, "(");
}

function contract(lines, start) {
  if (/^\s*(?:\w+\s+)*(?:interface|enum|type|struct|trait|protocol)\s+\w/.test(lines[start])) {
    return snippet(lines, start).replace(/^(?:(?:export|declare)\s+)+/, "");
  }
  if (!CLASS_HEADER.test(lines[start])) return signature(lines, start);
  const indent = (line) => line.search(/\S/);
  const base = indent(lines[start]);
  let end = start + 1;
  while (end < lines.length && (indent(lines[end]) > base || /^\s*(?:[){].*)?$/.test(lines[end]))) end++;
  const body = lines.slice(start + 1, end);
  const memberIndent = Math.min(...body.map(indent).filter((i) => i > base));
  const isPrivate = /^\s*(?:private|protected|_|#|(?:async\s+)?def\s+_(?!_init__\b))/;
  const isMember = /^\s*(?:[\w$]+\s+)*[\w$]+\s*[?!]?\s*(?:<[^(]*>)?[(:]/;
  const isPublic = (line) => isMember.test(line) && !isPrivate.test(line);
  const members = body
    .map((line, i) => (indent(line) === memberIndent && isPublic(line) ? signature(lines, start + 1 + i) : null))
    .filter(Boolean)
    .map((member) => member.replace(/^/gm, "  "));
  return [signature(lines, start), ...members].join("\n");
}

const TOKENS = new RegExp(
  [
    /(?<string>(["'`]).*?\2)/,
    /(?<keyword>\b(?:async|await|class|const|constructor|def|enum|export|extends|fn|for|from|fun|func|function|implements|import|in|interface|is|let|new|of|private|protected|public|readonly|return|static|type|var|with|as|except|catch)\b)/,
    /(?<constant>\b(?:string|number|boolean|void|unknown|any|never|null|undefined|true|false|None|True|False|int|float|str|bool|dict|list|bytes|\d+)\b)/,
    /(?<called>[\p{L}_$][\p{L}\p{N}_$]*(?=\s*(?:<[^()]*>)?\())/,
    /(?<type>\b[A-Z][\w$]*)/,
  ].map((r) => r.source).join("|"),
  "gu",
);
const TOKEN_CLASSES = { string: "pl-s", keyword: "pl-k", constant: "pl-c1", called: "pl-en", type: "pl-v" };

function colorize(code) {
  const parts = [];
  let last = 0;
  for (const match of code.matchAll(TOKENS)) {
    const kind = Object.keys(TOKEN_CLASSES).find((key) => match.groups[key]);
    const span = document.createElement("span");
    span.className = TOKEN_CLASSES[kind];
    span.textContent = match[0];
    parts.push(code.slice(last, match.index), span);
    last = match.index + match[0].length;
  }
  return [...parts, code.slice(last)];
}

async function readDefinition(path, target) {
  const visible = visibleLines(target.cell);
  const found = findVisible(visible, target);
  if (found === visible.clicked) return null;
  if (found >= 0) {
    const foundLine = visible.cells[found].dataset.lineAnchor.match(/\d+$/)[0];
    return { title: `line ${foundLine}`, code: contract(visible.lines, found) };
  }
  const { spec, name, owner, line, diffAnchor, before } = target;
  const isCalled = /^[\p{L}\p{N}_$]*\s*(?:<[^()]*>)?\(/u.test(line.slice(before.length));
  // Lowercase names that are not called are rarely definitions, and GitHub limits searches.
  if (!spec && owner === null && !isCalled && !/^[A-Z]/.test(name)) return null;
  const type = ownerType(visible, target);
  if (!spec && owner !== null && !type) return null;
  const definition = await findDefinition(path, target, type);
  const clickedLine = Number(target.cell.dataset.lineAnchor.match(/\d+$/)[0]);
  if (!definition || (definition.diffId === diffAnchor && definition.line === clickedLine)) return null;
  const rawUrl = definition.url.replace("/blob/", "/raw/").replace(/#.*/, "");
  const text = await once(rawUrl, async () => {
    const response = await fetch(rawUrl);
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    return response.text();
  });
  const lines = text.split(/\r?\n/);
  const fileName = definition.filePath.split("/").pop();
  if (!spec) return { title: `${fileName}, line ${definition.line}`, code: contract(lines, definition.line - 1) };
  const symbols = await fetchSymbols(definition.url.replace(/^https:\/\/github\.com|#.*/g, ""));
  const topLevel = symbols.filter((s) => s.fully_qualified_name === s.name).slice(0, 5);
  const code = topLevel.map((s) => contract(lines, s.ident_utf16.start.line_number)).join("\n\n");
  return code ? { title: fileName, code } : null;
}

let previewKey = null;
let previewTimer;

function hidePreview() {
  previewKey = null;
  clearTimeout(previewTimer);
  document.getElementById("pr-lines-viewed-preview")?.remove();
}

function renderPreview({ title, code }, { x, y }) {
  document.getElementById("pr-lines-viewed-preview")?.remove();
  const popup = document.createElement("div");
  popup.id = "pr-lines-viewed-preview";
  popup.setAttribute("role", "tooltip");
  const pre = document.createElement("pre");
  const lines = code.split("\n");
  pre.append(...colorize(lines.slice(0, PREVIEW_LINES).join("\n")), lines.length > PREVIEW_LINES ? "\n…" : "");
  const source = document.createElement("div");
  source.textContent = title;
  popup.append(pre, source);
  document.body.append(popup);
  const { width, height } = popup.getBoundingClientRect();
  const below = y + 18;
  popup.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
  popup.style.top = `${below + height < innerHeight ? below : Math.max(8, y - height - 14)}px`;
}

function isOverText({ caret }, { x, y }) {
  const range = document.createRange();
  range.selectNodeContents(caret.offsetNode);
  return [...range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
}

function isPlainText({ caret }) {
  return caret.offsetNode.parentElement.closest(".pl-c, .pl-s, .pl-s1")?.matches(".pl-c, .pl-s");
}

function onHover(event) {
  const at = { x: event.clientX, y: event.clientY };
  const target = event.buttons ? null : readTarget(event.target, at.x, at.y);
  if (!target || !isOverText(target, at) || (!target.spec && isPlainText(target))) return hidePreview();
  const wordStart = target.before.replace(/[\p{L}\p{N}_$]*$/u, "").length;
  const key = `${target.cell.dataset.lineAnchor}:${target.spec ?? wordStart}`;
  if (key === previewKey) return;
  hidePreview();
  previewKey = key;
  previewTimer = setTimeout(async () => {
    const preview = await readDefinition(location.pathname, target).catch(() => null);
    if (preview && key === previewKey) renderPreview(preview, at);
  }, HOVER_DELAY);
}

const EDITORS = {
  vscode: { name: "VS Code", url: (file, line) => `vscode://file/${file}:${line}` },
  cursor: { name: "Cursor", url: (file, line) => `cursor://file/${file}:${line}` },
  zed: { name: "Zed", url: (file, line) => `zed://file/${file}:${line}` },
  idea: { name: "IntelliJ IDEA", url: (file, line) => `idea://open?file=/${file}&line=${line}` },
  pycharm: { name: "PyCharm", url: (file, line) => `pycharm://open?file=/${file}&line=${line}` },
};

function cleanFolder(text) {
  const folder = text.trim().replace(/^(["'])(.*)\1$/, "$2").replaceAll("\\", "/").replace(/\/+$/, "");
  return /^(?:\/|[A-Za-z]:\/)./.test(folder) ? folder : null;
}

function editorUrl(editor, folder, filePath, line) {
  const parts = `${folder}/${filePath}`.split("/").filter(Boolean);
  const encoded = parts.map((part, i) => (i === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)));
  return EDITORS[editor].url(encoded.join("/"), line);
}

// Lines on the old side have no number in the new file, so use the place where they were.
function newLine(rows, clicked) {
  const right = (row) => Number(row.map((anchor) => anchor.match(/R(\d+)$/)?.[1]).find(Boolean) ?? 0);
  if (!rows.some(right)) return null;
  if (right(rows[clicked])) return right(rows[clicked]);
  const before = rows.slice(0, clicked).findLast(right);
  return before ? right(before) + 1 : 1;
}

const repoKey = (path) => path.split("/").slice(1, 3).join("/").toLowerCase();

let editorTarget = null;

function hideEditorButton() {
  editorTarget = null;
  document.getElementById("pr-lines-viewed-editor")?.remove();
}

function showEditorButton(event) {
  if (event.target.closest?.("#pr-lines-viewed-editor")) return;
  const cell = event.buttons ? null : event.target.closest?.("[data-diff-anchor] [data-line-anchor]");
  if (!cell || !PR_CHANGES.test(location.pathname)) return hideEditorButton();
  if (cell === editorTarget) return;
  hideEditorButton();
  editorTarget = cell;
  const button = document.createElement("button");
  button.id = "pr-lines-viewed-editor";
  button.type = "button";
  button.textContent = "↗";
  button.title = "Open this line in your editor\nShift+click to change the editor or folder";
  button.ariaLabel = "Open this line in your editor";
  button.addEventListener("click", (click) => openInEditor(cell, click));
  document.body.append(button);
  const { right, top } = cell.getBoundingClientRect();
  button.style.left = `${Math.min(right, innerWidth) - button.offsetWidth - 2}px`;
  button.style.top = `${top}px`;
}

function askEditor(repo, settings, hasHelper, reason) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.id = "pr-lines-viewed-setup";
    dialog.innerHTML = `<form method="dialog">
      <h2>Open in your editor</h2>
      <label>Editor <select name="editor"></select></label>
      <label><span></span> <input name="folder" spellcheck="false" autocomplete="off"></label>
      <p></p>
      <div><button value="cancel" formnovalidate>Cancel</button><button value="save">Save and open</button></div>
    </form>`;
    const form = dialog.querySelector("form");
    const { editor, folder } = form.elements;
    editor.append(...Object.entries(EDITORS).map(([id, { name }]) => new Option(name, id)));
    editor.value = settings.editor ?? "vscode";
    dialog.querySelector("span").textContent = `Folder of ${repo} on this computer`;
    dialog.querySelector("p").textContent = hasHelper
      ? `${reason ? `${reason}. ` : ""}Leave the folder empty to find it automatically.`
      : "Run pwd in the repo folder to get its full path. Check out the PR branch so that the lines match.";
    folder.required = !hasHelper;
    folder.value = settings.folders[repo] ?? "";
    folder.placeholder = IS_MAC ? "/Users/you/code/repo" : "/home/you/code/repo";
    const isValid = () => cleanFolder(folder.value) || (hasHelper && !folder.value.trim());
    const check = () => folder.setCustomValidity(isValid() ? "" : "Enter the full path, not one that starts with ~");
    folder.addEventListener("input", check);
    check();
    // Enter presses the first button in a form, which is Cancel here.
    folder.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      form.requestSubmit(form.querySelector("[value=save]"));
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      const isSaved = dialog.returnValue === "save";
      resolve(isSaved ? { editor: editor.value, folder: cleanFolder(folder.value) } : null);
    });
    document.body.append(dialog);
    dialog.showModal();
    folder.focus();
  });
}

let isOpeningEditor = false;

function followEditorLink(url) {
  isOpeningEditor = true;
  location.href = url;
  isOpeningEditor = false;
}

// An editor link keeps the page open, so GitHub must not warn about losing an unsent comment.
function skipLeaveWarning(event) {
  if (isOpeningEditor) event.stopImmediatePropagation();
}

async function openCopy(request, x, y) {
  const progress = showMessage("Opening the PR's code…", x, y, 300000);
  const result = await chrome.runtime.sendMessage(request);
  progress.remove();
  return result;
}

async function openInEditor(cell, { shiftKey, clientX: x, clientY: y }) {
  const path = location.pathname;
  const repo = repoKey(path);
  const table = cell.closest("[data-diff-anchor]");
  const rows = [...table.querySelectorAll("tr")].filter((row) => row.querySelector("[data-line-anchor]"));
  const anchors = rows.map((row) => [...row.querySelectorAll("[data-line-anchor]")].map((c) => c.dataset.lineAnchor));
  const line = newLine(anchors, rows.indexOf(cell.closest("tr")));
  if (!line) return showMessage("This PR deletes the file", x, y);
  try {
    const { editor, folders = {} } = await chrome.storage.local.get(["editor", "folders"]);
    let choice = { editor, folder: folders[repo] };
    const ask = async (hasHelper, reason) => {
      const answer = await askEditor(repo, { editor: choice.editor, folders }, hasHelper, reason);
      if (!answer) return false;
      choice = answer;
      folders[repo] = answer.folder ?? undefined;
      await chrome.storage.local.set({ editor: answer.editor, folders });
      return true;
    };
    if (shiftKey || !EDITORS[editor]) {
      const { ok } = await chrome.runtime.sendMessage({ type: "ping" });
      if (!(await ask(ok))) return;
    }
    const { diffSummaries, pullRequest } = await once(path, () => fetchChanges(path));
    const file = diffSummaries.find((f) => `diff-${f.pathDigest}` === table.dataset.diffAnchor);
    const number = Number(path.split("/")[4]);
    const request = { repo, number, commit: pullRequest.comparison.headOid, path: file.path, line };
    let result = await openCopy({ ...request, ...choice }, x, y);
    while (result.code === "folder") {
      if (!(await ask(true, result.error))) return;
      result = await openCopy({ ...request, ...choice }, x, y);
    }
    if (result.code === "no-helper") {
      if (!choice.folder && !(await ask(false))) return;
      return followEditorLink(editorUrl(choice.editor, choice.folder, file.path, line));
    }
    if (result.error) return showMessage(result.error, x, y, 8000);
    if (!result.opened) followEditorLink(editorUrl(choice.editor, result.folder, file.path, line));
    chrome.runtime.sendMessage({ type: "clean" });
    if (!result.isCurrent) showMessage("Not updated to the latest PR code, because this folder has your own changes", x, y, 8000);
  } catch {
    showMessage("Could not open the editor, reload the page", x, y);
  }
}

async function fetchOpenCount(url) {
  return Object.values(await fetchPayload(url)).find((route) => route?.openCount !== undefined).openCount;
}

function findSidebarLinks(label) {
  // The repository tab and the global menu also have a "Pull requests" link.
  const links = '//a[not(@data-tab-item) and not(@href="/pulls")]';
  const found = document.evaluate(`${links}//text()[normalize-space()="${label}"]`, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE);
  return Array.from({ length: found.snapshotLength }, (_, i) => found.snapshotItem(i).parentElement.closest("a"));
}

let countedUrl = null;

function renderSidebarCounts() {
  const list = location.pathname.match(PR_LIST)?.[1];
  const isNewPage = location.href !== countedUrl;
  countedUrl = location.href;
  if (!list) return document.querySelectorAll(".pr-lines-viewed-sidebar-count").forEach((el) => el.remove());
  for (const [label, filter] of Object.entries(SIDEBAR_FILTERS)) {
    const url = `${list}?${new URLSearchParams({ q: `is:pr state:open ${filter}` })}`;
    const savedCount = `pr-lines-viewed-count:${url}`;
    if (isNewPage) fetchOpenCount(url).then((count) => sessionStorage.setItem(savedCount, count), () => {});
    const count = sessionStorage.getItem(savedCount);
    for (const link of findSidebarLinks(label)) {
      let number = link.querySelector(".pr-lines-viewed-sidebar-count");
      if (count === null) {
        number?.remove();
        continue;
      }
      if (!number) {
        number = document.createElement("span");
        number.className = "pr-lines-viewed-sidebar-count";
        link.append(number);
      }
      const shown = Number(count).toLocaleString();
      if (number.textContent !== shown) number.textContent = shown;
    }
  }
}

function start() {
  document.addEventListener("click", openDefinition, true);
  document.addEventListener("keydown", onJumpShortcut, true);
  document.addEventListener("mousemove", onHover, true);
  document.addEventListener("mousemove", showEditorButton, true);
  document.addEventListener("mousedown", hidePreview, true);
  document.documentElement.addEventListener("mouseleave", hidePreview);
  document.documentElement.addEventListener("mouseleave", hideEditorButton);
  window.addEventListener("scroll", hideEditorButton, true);
  window.addEventListener("beforeunload", skipLeaveWarning, true);
  window.addEventListener("beforeunload", (event) => unsaved && event.preventDefault());
  for (const type of ["scroll", "blur"]) window.addEventListener(type, hidePreview, true);
  const badge = document.createElement("span");
  badge.id = "pr-lines-viewed-count";
  let current = null;
  let loaded = null;
  let saving = Promise.resolve();
  let unsaved = 0;

  const show = (parts) =>
    badge.replaceChildren(
      ...Object.entries(parts).map(([name, { text, fraction, title = "" }]) => {
        const part = document.createElement("span");
        part.className = name;
        part.title = title;
        if (fraction !== undefined) part.append(createRing(fraction));
        part.append(text);
        return part;
      }),
    );

  // Updates GitHub's Viewed boxes and counter through page.js. Returns false if GitHub's page has changed too much.
  function showViewed(files, viewed) {
    for (const file of files) file.markedAsViewed = viewed;
    current = null;
    const detail = JSON.stringify({ paths: files.map((f) => f.path), viewed });
    const isShown = !badge.dispatchEvent(new CustomEvent("pr-lines-viewed-set", { bubbles: true, cancelable: true, detail }));
    render(loaded.path, loaded.files);
    renderViewedBoxes();
    return isShown;
  }

  async function setViewed(files, viewed) {
    const { path } = loaded;
    const isShown = showViewed(files, viewed);
    unsaved++;
    // One save at a time, so that ticking and clearing the same file reach GitHub in order.
    const save = saving.then(() => saveAll(path, files, viewed));
    saving = save;
    const failed = await save;
    unsaved--;
    const isSamePage = loaded?.path === path;
    if (failed.length && isShown && isSamePage) showViewed(failed, !viewed);
    if (failed.length) alert(`${failed.length} of ${files.length} files could not be saved.`);
    if (!isShown && isSamePage && !unsaved) location.reload();
  }

  // Asks page.js which files of a folder the tree shows. Returns null if GitHub's page has changed too much.
  function findShown(item) {
    item.dispatchEvent(new CustomEvent("pr-lines-viewed-shown", { bubbles: true }));
    const paths = JSON.parse(item.dataset.prLinesViewedShown ?? "null");
    delete item.dataset.prLinesViewedShown;
    return paths && new Set(paths);
  }

  function createViewedBox(item) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "pr-lines-viewed-box";
    // Without this, GitHub also folds the folder or scrolls to the file.
    for (const type of ["click", "keydown"]) box.addEventListener(type, (event) => event.stopPropagation());
    box.addEventListener("change", () => {
      const viewed = box.checked;
      const files = loaded.groups.get(item.id);
      // A filter can hide some of the folder's files, and those must stay as they are.
      const shown = item.hasAttribute("aria-expanded") ? findShown(item) : new Set([item.id]);
      if (shown) return setViewed(files.filter((f) => f.markedAsViewed !== viewed && shown.has(f.path)), viewed);
      renderViewedBoxes();
      const { right, top } = box.getBoundingClientRect();
      showMessage("Could not read this folder, tick its files one by one", right, top, 5000);
    });
    return box;
  }

  function createMigrationWarning() {
    const warning = document.createElement("span");
    warning.className = "pr-lines-viewed-warning";
    warning.textContent = "\u26A0\uFE0E";
    warning.title = "Migration file: it changes the database, so review it with extra care";
    warning.role = "img";
    warning.ariaLabel = warning.title;
    return warning;
  }

  function renderHeaderWarnings() {
    for (const file of loaded.files.filter((f) => isMigrationFile(f.path))) {
      const title = document.getElementById(`diff-${file.pathDigest}`)?.querySelector("h3")?.parentElement;
      if (title && !title.querySelector(".pr-lines-viewed-warning")) title.append(createMigrationWarning());
    }
  }

  function renderViewedBoxes() {
    for (const item of document.querySelectorAll('[role="tree"][aria-label="File Tree"] [role="treeitem"]')) {
      const files = loaded.groups.get(item.id);
      const row = item.firstElementChild;
      let box = row.querySelector(".pr-lines-viewed-box");
      let count = row.querySelector(".pr-lines-viewed-progress");
      const isFolder = item.hasAttribute("aria-expanded");
      const warning = row.querySelector(".pr-lines-viewed-warning");
      const isMigration = Boolean(files) && !isFolder && isMigrationFile(item.id);
      if (!isMigration) warning?.remove();
      else if (!warning) row.append(createMigrationWarning());
      if (!files) {
        box?.remove();
        count?.remove();
        continue;
      }
      if (!box) row.append((box = createViewedBox(item)));
      const viewed = files.filter((f) => f.markedAsViewed).length;
      box.checked = viewed === files.length;
      box.disabled = box.indeterminate = viewed > 0 && !box.checked;
      box.title = isFolder ? `${viewed} of ${files.length} files viewed in ${item.id}` : viewed ? "Viewed" : "Not viewed";
      box.ariaLabel = `Viewed: ${isFolder ? "all files in " : ""}${item.id}`;
      if (!isFolder) continue;
      if (!count) {
        count = document.createElement("span");
        count.className = "pr-lines-viewed-progress";
        count.ariaHidden = "true";
        row.append(count);
      }
      const text = `${viewed}/${files.length}`;
      if (count.textContent !== text) count.replaceChildren(text, createRing(viewed / files.length));
    }
  }

  function addButton(label, files, viewed, question) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = files.length === 0;
    button.addEventListener("click", () => {
      if (!question || confirm(question)) setViewed(files, viewed);
    });
    badge.insertBefore(button, badge.querySelector(".added"));
  }

  function render(path, files) {
    loaded = { path, files, groups: groupByPath(files) };
    show(format(summarize(files)));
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
      if (summary?.viewedFiles === expected) return render(path, files);
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      if (key !== current) return;
    }
    show({ error: { text: "Line count unavailable, reload page" } });
  }

  setInterval(() => {
    renderSidebarCounts();
    const path = location.pathname;
    const counter = PR_CHANGES.test(path) ? findCounter() : null;
    if (!counter) {
      current = null;
      loaded = null;
      clearJumps();
      requests.clear();
      badge.remove();
      badge.replaceChildren();
      return;
    }
    if (counter.element.previousElementSibling !== badge) counter.element.before(badge);
    if (loaded?.path === path) {
      renderViewedBoxes();
      renderHeaderWarnings();
      if (unsaved) return;
    }
    const key = `${path}#${counter.viewedFiles}`;
    if (key === current) return;
    current = key;
    refresh(key, path, counter.viewedFiles);
  }, 500);
}

if (typeof document !== "undefined") start();
else module.exports = { summarize, format, isTestFile, isMigrationFile, groupByPath, wordAt, definitionSearchUrl, filesToSearch, findLocal, findMember, findSymbol, typeOf, importAt, submodule, resolveImport, snippet, contract, cleanFolder, editorUrl, newLine, ownerOf };
