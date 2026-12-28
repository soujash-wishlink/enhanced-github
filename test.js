const assert = require("node:assert");
const { summarize, format, isTestFile } = require("./content.js");

const summary = summarize([
  { linesAdded: 1000, linesDeleted: 200, markedAsViewed: true },
  { linesAdded: 799, linesDeleted: 1, markedAsViewed: false },
  { linesAdded: 0, linesDeleted: 0, markedAsViewed: true },
]);
assert.deepStrictEqual(summary, {
  viewedFiles: 2,
  added: { viewed: 1000, total: 1799 },
  deleted: { viewed: 200, total: 201 },
});
assert.strictEqual(format(summary).percent, "60%");
assert.strictEqual(format(summarize([])).percent, "100%");
for (const path of [
  "app/tests/factories.py", "app/test_models.py", "app/tests.py", "conftest.py", "src/__tests__/a.js",
  "src/a.test.tsx", "src/a.spec.ts", "src/inspect-test.js", "pkg/a_test.go", "app/src/test/FooTest.kt",
]) assert(isTestFile(path), path);
for (const path of ["app/latest.py", "contest/views.py", "src/testimonials.tsx", "app/models.py"])
  assert(!isTestFile(path), path);
console.log("ok");
