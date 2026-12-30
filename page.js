// Runs in GitHub's own page context, because the data behind its Viewed boxes and counter is out of reach of content.js.
function markViewed(contexts, paths, viewed) {
  const store = contexts.find((c) => typeof c?.getState === "function" && c.getState().summariesViewedStatus && c.setState);
  if (!store) return false;
  const state = store.getState();
  const changed = paths.filter((path) => Boolean(state.summariesViewedStatus[path]) !== viewed);
  const patch = Object.fromEntries(changed.map((path) => [path, viewed]));
  store.setState({
    summariesViewedStatus: { ...state.summariesViewedStatus, ...patch },
    summariesViewedCount: state.summariesViewedCount + (viewed ? 1 : -1) * changed.length,
    collapsedFilesMap: { ...state.collapsedFilesMap, ...patch },
  });
  // GitHub shows this cached copy when you leave the tab and come back.
  const cache = contexts.find((c) => typeof c?.getQueryCache === "function");
  for (const { queryKey, state: { data } } of cache?.getQueryCache().findAll({ type: "active" }) ?? []) {
    if (!data?.payload?.diffSummaries || !data.payload.user) continue;
    const diffSummaries = data.payload.diffSummaries.map((f) =>
      Object.hasOwn(patch, f.path) ? { ...f, markedAsViewed: viewed } : f,
    );
    const user = { ...data.payload.user, viewedFilesCount: diffSummaries.filter((f) => f.markedAsViewed).length };
    cache.setQueryData(queryKey, { ...data, payload: { ...data.payload, user, diffSummaries } });
  }
  return true;
}

function contextsAbove(element) {
  const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
  const contexts = [];
  for (let fiber = element[key]; fiber; fiber = fiber.return) contexts.push(fiber.memoizedProps?.value);
  return contexts;
}

// Lists the files in a folder of GitHub's file tree. Files that a filter hides are not in the tree's data.
function shownPaths(element, folder) {
  const root = element?.props?.directory;
  if (!root) return [element?.props?.children].flat().map((child) => child && shownPaths(child, folder)).find(Boolean) ?? null;
  const find = (directory) =>
    directory.path === folder ? directory : directory.directories.map(find).find(Boolean);
  const list = ({ files, directories }) => [...files.map((file) => file.filePath), ...directories.flatMap(list)];
  const found = find(root);
  return found ? list(found) : null;
}

if (typeof document !== "undefined") {
  document.addEventListener("pr-lines-viewed-shown", (event) => {
    const tree = event.target.closest('[role="tree"]');
    const props = Object.keys(tree).find((name) => name.startsWith("__reactProps$"));
    event.target.dataset.prLinesViewedShown = JSON.stringify(shownPaths({ props: tree[props] }, event.target.id));
  });
  document.addEventListener("pr-lines-viewed-set", (event) => {
    const { paths, viewed } = JSON.parse(event.detail);
    // Tells content.js that the page is up to date, so it does not need to reload.
    if (markViewed(contextsAbove(event.target.parentElement), paths, viewed)) event.preventDefault();
  });
} else module.exports = { markViewed, shownPaths };
