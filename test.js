const assert = require("node:assert");
const { summarize, format, isTestFile, wordAt, definitionSearchUrl, filesToSearch, findLocal, findMember } = require("./content.js");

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
assert.strictEqual(format(summary).overall.text, "60%");
assert.strictEqual(format(summary).deleted.text, "200 / 201");
assert.strictEqual(format(summarize([])).overall.text, "100%");
for (const path of [
  "app/tests/factories.py", "app/test_models.py", "app/tests.py", "conftest.py", "src/__tests__/a.js",
  "src/a.test.tsx", "src/a.spec.ts", "src/inspect-test.js", "pkg/a_test.go", "app/src/test/FooTest.kt",
]) assert(isTestFile(path), path);
for (const path of ["app/latest.py", "contest/views.py", "src/testimonials.tsx", "app/models.py"])
  assert(!isTestFile(path), path);
assert.strictEqual(wordAt("await user.save_all(x)", 13), "save_all");
assert.strictEqual(wordAt("a + 42", 5), null);
assert.strictEqual(
  new URL(definitionSearchUrl("/react/react/pull/1/changes", "$get")).searchParams.get("q"),
  "repo:react/react symbol:/^\\$get$/",
);
const files = ["a.test.ts", "b.py", "c.js", "d.tsx"].map((path) => ({ path }));
assert.deepStrictEqual(filesToSearch(files, files[3]).map((f) => f.path), ["d.tsx", "c.js", "a.test.ts"]);
const python = `class Rpc:
    def other(self, token):
        access_token = 1
    def _rpc(self, request: Request) -> Response:
        access_token = request.accessToken

        if not access_token:
            raise ValueError("x")
        phone_number = verify(token=access_token)
        login(
            phone_number=phone_number,
        )
        for item, count in rows:
            use(phone_number, item, token)
        def inner(
            limit: int,
        ):
            return limit + phone_number`.split("\n");
const local = (line, name) => findLocal(python, line, name, true);
assert.strictEqual(local(6, "access_token"), 4);
assert.strictEqual(local(4, "access_token"), 4);
assert.strictEqual(local(4, "request"), 3);
assert.strictEqual(local(13, "phone_number"), 8);
assert.strictEqual(local(13, "item"), 12);
assert.strictEqual(local(13, "token"), -1);
assert.strictEqual(local(17, "limit"), 15);
assert.strictEqual(local(17, "phone_number"), 8);
assert.strictEqual(local(6, "ValueError"), -1);
const js = ["const { a, b: c } = props;", "const [open, setOpen] = useState(0);", "items.map((row) => {", "  setOpen(c, row, a);"];
for (const [name, line] of [["a", 0], ["c", 0], ["setOpen", 1], ["row", 2], ["props", -1]])
  assert.strictEqual(findLocal(js, 3, name, false), line, name);
const ts = `export class Other {
  private storage: string;
}
export class ReadAll {
  count = 0;
  constructor(private readonly storage: Port, private readonly users: Users) {}

  execute(): Record<string, string> {
    this.late = this.count;
    return this.storage.read(this.users);
  }
}
this.storage;`.split("\n");
for (const [name, line] of [["storage", 5], ["users", 5], ["count", 4], ["execute", 7], ["late", 8], ["Port", -1]])
  assert.strictEqual(findMember(ts, 9, name), line, name);
assert.strictEqual(findMember(ts, 12, "storage"), -1);
const py = `class A(
    Base,
):
    limit: int = 1

    def __init__(self, users):
        self._users = users

    def run(self):
        if self._users == self.limit:
            self.run()`.split("\n");
for (const [name, line] of [["_users", 6], ["limit", 3], ["run", 8], ["users", -1]])
  assert.strictEqual(findMember(py, 9, name), line, name);
console.log("ok");
