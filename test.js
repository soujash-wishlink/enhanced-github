const assert = require("node:assert");
const { summarize, format, isTestFile, wordAt, definitionSearchUrl, filesToSearch, findLocal, findMember, findSymbol, typeOf } = require("./content.js");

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
const typed = `export class A {
  constructor(private readonly storage: StoragePort, private readonly log?: Readonly<Logger>) {}

  run(user: User | null, size: number) {
    const cart = new Cart<Item>(user);
    const total = cart.sum();
    done();
  }
}`.split("\n");
const methods = ["class A {", "  first(a: A) {", "    go(a);", "  }", "  async second(b?: B, c = 1): Promise<void> {",
  "    if (d) {", "      go(a, b, c, d);", "    } catch (e) {", "      log(e, b);"];
for (const [clicked, name, line] of [[6, "a", -1], [6, "b", 4], [6, "c", 4], [6, "d", -1], [8, "e", 7], [8, "b", 4], [2, "a", 1]])
  assert.strictEqual(findLocal(methods, clicked, name, false), line, name);
for (const [owner, type] of [
  ["this.storage", "StoragePort"], ["this.log", "Logger"], ["user", "User"], ["cart", "Cart"],
  ["size", null], ["total", null], ["Money", "Money"], ["this.a.b", null], [".b", null], ["", null], ["other.b", null],
])
  assert.strictEqual(typeOf(typed, 6, owner, false), type, owner);
const injected = `class A:
    def __init__(self, users: UsersPort, repo: Optional[ports.Repo] = None):
        self._users = users
        self._repo = repo
        self._clock: Clock = clock

    def run(self):
        done()`.split("\n");
for (const [owner, type] of [["self._users", "UsersPort"], ["self._repo", "Repo"], ["self._clock", "Clock"]])
  assert.strictEqual(typeOf(injected, 7, owner, true), type, owner);
const symbols = ["Other", "Other.read", "Port", "Port.read"].map((fully_qualified_name) => ({
  name: fully_qualified_name.split(".").pop(),
  fully_qualified_name,
}));
assert.strictEqual(findSymbol(symbols, "read", "Port"), symbols[3]);
assert.strictEqual(findSymbol(symbols, "missing", "Port"), symbols[2]);
assert.strictEqual(findSymbol(symbols, "read", null), symbols[1]);
console.log("ok");
