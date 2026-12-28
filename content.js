const PR_CHANGES = /^\/[^/]+\/[^/]+\/pull\/\d+\/(files|changes)/;
const VIEWED_LABEL = /^([\d,]+) of [\d,]+ files? viewed$/;
const MAX_ATTEMPTS = 6;
const PARALLEL_SAVES = 5;
const PARALLEL_LOOKUPS = 10;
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

const symbolRequests = new Map();

function fetchSymbols(fileUrl) {
  if (!symbolRequests.has(fileUrl)) {
    const request = fetchPayload(fileUrl).then(
      (payload) => Object.values(payload).find((route) => route?.symbols)?.symbols.symbols ?? [],
    );
    request.catch(() => symbolRequests.delete(fileUrl));
    symbolRequests.set(fileUrl, request);
  }
  return symbolRequests.get(fileUrl);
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
  const payload = await fetchPayload(definitionSearchUrl(path, type));
  const results = Object.values(payload).find((route) => route?.results)?.results ?? [];
  const paths = [...new Set(results.map((result) => result.path))].slice(0, PARALLEL_LOOKUPS);
  const found = await Promise.all(
    paths.map(async (filePath) => {
      const url = blobUrl(path, changes, filePath);
      const symbol = findSymbol(await fetchSymbols(url).catch(() => []), name, type);
      return symbol && { symbol, url: `https://github.com${url}#L${symbol.ident_utf16.start.line_number + 1}` };
    }),
  );
  const types = found.filter(Boolean);
  const members = types.filter(({ symbol }) => symbol.name === name);
  const matches = members.length ? members : types;
  return matches.length === 1 ? { url: matches[0].url } : null;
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
  if (!file) return { url };
  const lines = diffContents.find((diff) => diff.pathDigest === file.pathDigest)?.diffLines;
  const mayBeInDiff = !lines || lines.some((l) => l.right === line);
  return { url, diffId: `diff-${file.pathDigest}`, line, mayBeInDiff };
}

async function findImport(path, changes, specs, diffAnchor, isPython) {
  const [, owner, repo] = path.split("/");
  const response = await fetch(`/${owner}/${repo}/tree-list/${changes.pullRequest.comparison.headOid}`, {
    headers: { accept: "application/json", "x-requested-with": "XMLHttpRequest" },
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
  const { paths } = await response.json();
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
  const match = text.match(/([\p{L}\p{N}_$.]*)[?!]?\.\s*[\p{L}\p{N}_$]*$/u);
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

function showLocal({ cells, lines, clicked }, owner, name, isPython, origin) {
  const isOwnMember = OWN_INSTANCE.includes(owner);
  if (owner !== null && !isOwnMember) return false;
  const found = isOwnMember
    ? findMember(lines, clicked, name)
    : findLocal(lines, clicked, name, isPython);
  if (found < 0) return false;
  jumpTo(cells[found], origin);
  return true;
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
  const payload = await fetchPayload(searchUrl);
  const search = Object.values(payload).find((route) => route?.result_count !== undefined);
  return search?.result_count === 0 && !search.errors?.length;
}

function showMessage(text, x, y) {
  document.getElementById("pr-lines-viewed-message")?.remove();
  const message = document.createElement("div");
  message.id = "pr-lines-viewed-message";
  message.setAttribute("role", "status");
  message.textContent = text;
  message.style.left = `${Math.min(x, innerWidth - 340)}px`;
  message.style.top = `${Math.min(y + 14, innerHeight - 50)}px`;
  document.body.append(message);
  setTimeout(() => message.remove(), 2500);
}

async function openDefinition(event) {
  const path = location.pathname;
  if (!(event.metaKey || event.ctrlKey) || !PR_CHANGES.test(path)) return;
  const cell = event.target.closest("[data-line-anchor]");
  if (!cell || !event.target.closest("[data-diff-text-inner]")) return;
  const caret = document.caretPositionFromPoint(event.clientX, event.clientY);
  if (caret?.offsetNode.nodeType !== Node.TEXT_NODE) return;
  const table = event.target.closest("[data-diff-anchor]");
  const isPython = table?.ariaLabel?.trim().endsWith(".py") ?? false;
  const before = textBefore(cell, caret);
  const line = cell.querySelector("[data-diff-text-inner]").textContent;
  const spec = importAt(line, before.length, isPython);
  const name = wordAt(caret.offsetNode.data, caret.offset);
  if (!spec && !name) return;
  event.preventDefault();
  event.stopPropagation();
  const origin = position(cell);
  const owner = ownerOf(before);
  const visible = visibleLines(cell);
  if (!spec && showLocal(visible, owner, name, isPython, origin)) return;
  const type = owner && typeOf(visible.lines, visible.clicked, owner, isPython);
  const diffAnchor = table?.dataset.diffAnchor;
  // Chrome blocks new tabs about 5 seconds after a click, so slow lookups reserve one early.
  let tab = null;
  const reserveTab = setTimeout(() => (tab = window.open("about:blank", "_blank")), 3000);
  const definition = await fetchChanges(path)
    .then(async (changes) => {
      const child = isPython ? submodule(line, spec ? null : name) : null;
      const file = spec || child ? await findImport(path, changes, [spec, child], diffAnchor, isPython) : null;
      if (spec || file) return file;
      const found = await findInPullRequest(path, changes, name, type, diffAnchor);
      return found ?? (type ? findInRepo(path, changes, name, type) : null);
    })
    .catch(() => undefined);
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

function start() {
  document.addEventListener("click", openDefinition, true);
  document.addEventListener("keydown", onJumpShortcut, true);
  const badge = document.createElement("span");
  badge.id = "pr-lines-viewed-count";
  let current = null;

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
    badge.insertBefore(button, badge.querySelector(".added"));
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
    show({ error: { text: "Line count unavailable, reload page" } });
  }

  setInterval(() => {
    const path = location.pathname;
    const counter = PR_CHANGES.test(path) ? findCounter() : null;
    if (!counter) {
      current = null;
      clearJumps();
      badge.remove();
      badge.replaceChildren();
      return;
    }
    if (counter.element.previousElementSibling !== badge) counter.element.before(badge);
    const key = `${path}#${counter.viewedFiles}`;
    if (key === current) return;
    current = key;
    refresh(key, path, counter.viewedFiles);
  }, 500);
}

if (typeof document !== "undefined") start();
else module.exports = { summarize, format, isTestFile, wordAt, definitionSearchUrl, filesToSearch, findLocal, findMember, findSymbol, typeOf, importAt, submodule, resolveImport };
