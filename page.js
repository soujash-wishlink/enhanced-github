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

if (typeof document !== "undefined") {
  document.addEventListener("pr-lines-viewed-set", (event) => {
    const { paths, viewed } = JSON.parse(event.detail);
    // Tells content.js that the page is up to date, so it does not need to reload.
    if (markViewed(contextsAbove(event.target.parentElement), paths, viewed)) event.preventDefault();
  });
} else module.exports = { markViewed };
