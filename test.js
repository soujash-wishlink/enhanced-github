const assert = require("node:assert");
const { summarize, format, isTestFile, isMigrationFile, groupByPath, wordAt, definitionSearchUrl, filesToSearch, findLocal, findMember, findSymbol, typeOf, importAt, submodule, resolveImport, snippet, contract, cleanFolder, editorUrl, newLine, ownerOf } = require("./content.js");
const { markViewed, shownPaths } = require("./page.js");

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
const groups = groupByPath(["src/a.js", "src/deep/b.js", "src-old/c.js", "lib/src/d.js", "e.js"].map((path) => ({ path })));
assert.deepStrictEqual(groups.get("src").map((f) => f.path), ["src/a.js", "src/deep/b.js"]);
assert.deepStrictEqual(groups.get("src/deep/b.js").map((f) => f.path), ["src/deep/b.js"]);
assert.deepStrictEqual(groups.get("e.js").map((f) => f.path), ["e.js"]);
assert(!groups.has(""));

let state = { summariesViewedStatus: { "a.js": true, "b.js": false }, summariesViewedCount: 1, collapsedFilesMap: { "a.js": true } };
const store = { getState: () => state, setState: (patch) => (state = { ...state, ...patch }) };
let cached = { payload: { user: { viewedFilesCount: 1 }, diffSummaries: [{ path: "a.js", markedAsViewed: true }, { path: "b.js" }] } };
const queries = {
  getQueryCache: () => ({ findAll: () => [{ queryKey: ["pr"], state: { data: cached } }, { queryKey: ["x"], state: {} }] }),
  setQueryData: (key, data) => (cached = data),
};
assert(markViewed([undefined, "x", queries, store], ["a.js", "b.js"], true));
assert.deepStrictEqual(state.summariesViewedStatus, { "a.js": true, "b.js": true });
assert.strictEqual(state.summariesViewedCount, 2);
assert.strictEqual(state.collapsedFilesMap["b.js"], true);
assert.strictEqual(cached.payload.user.viewedFilesCount, 2);
assert(cached.payload.diffSummaries[1].markedAsViewed);
assert(!markViewed([undefined, {}], ["a.js"], true));
const folder = (path, directories, ...files) => ({ path, directories, files: files.map((filePath) => ({ filePath })) });
const deep = folder("src/x/deep", [], "src/x/deep/b.js");
const shownTree = { props: { directory: folder("", [folder("src", [deep], "src/a.js"), folder("lib", [], "lib/c.js")], "d.js") } };
assert.deepStrictEqual(shownPaths(shownTree, "src"), ["src/a.js", "src/x/deep/b.js"]);
assert.deepStrictEqual(shownPaths({ props: { children: [null, shownTree] } }, "src/x/deep"), ["src/x/deep/b.js"]);
assert.strictEqual(shownPaths(shownTree, "gone"), null);
assert.strictEqual(shownPaths({ props: { children: "x" } }, "src"), null);
for (const path of [
  "app/tests/factories.py", "app/test_models.py", "app/tests.py", "conftest.py", "src/__tests__/a.js",
  "src/a.test.tsx", "src/a.spec.ts", "src/inspect-test.js", "pkg/a_test.go", "app/src/test/FooTest.kt",
  "spec/models/user_spec.rb", "specs/login.ts", "src/a.test.tsx.snap", "src/a.spec.mjs", "app/tests/data.json",
]) assert(isTestFile(path), path);
for (const path of [
  "app/latest.py", "contest/views.py", "src/testimonials.tsx", "app/models.py", "api/openapi.spec.yaml",
  "docs/specs/payment.md", "spec/openapi.json", "load-test.env", "docs/how-to-test.md",
])
  assert(!isTestFile(path), path);
for (const path of ["atg/migrations/0768_features.py", "migrations/0001_initial.py", "prisma/migrations/20260101_init/migration.sql"])
  assert(isMigrationFile(path), path);
for (const path of [
  "atg/migrations/__init__.py", "atg/migrations/Brand Tagging.csv", "app/management/commands/migrate.py",
  "userapp/migration_utility/tracker.py", "app/tests/test_migration_creates_tables.py", "atg/migrations",
]) assert(!isMigrationFile(path), path);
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
for (const [text, owner] of [
  ["return pro", null], ["user.na", "user"], ["return this.storage.re", "this.storage"], ["go().na", ""],
  ["return <A {...pro", null], ["go(...", null], ["[...this.ro", "this"], ["{ ...user.na", "user"],
])
  assert.strictEqual(ownerOf(text), owner, text);
const importLine = "import type { Port } from '@/feature/ports/storage-port';";
assert.strictEqual(importAt(importLine, 45, false), "@/feature/ports/storage-port");
assert.strictEqual(importAt(importLine, 15, false), null);
assert.strictEqual(importAt("const a = 'hello';", 13, false), null);
assert.strictEqual(importAt("jest.mock('./a');", 12, false), "./a");
assert.strictEqual(importAt("from app.users import User", 12, true), "app.users");
assert.strictEqual(importAt("from app.users import User", 24, true), null);
const tree = [
  "src/feature/ports/storage-port.ts", "other/feature/ports/storage-port.ts", "src/feature/actions/index.ts",
  "src/feature/actions/read.ts", "src/feature/actions/read.test.ts", "src/theme.web.tsx", "src/a.json", "src/lib/react.ts",
  "app/users.py", "app/orders/__init__.py", "app/orders/models.py", "app/lib/json.py",
];
for (const [spec, file] of [
  ["@/feature/ports/storage-port", tree[0]], ["../ports/storage-port", tree[0]], [".", tree[2]], ["./read", tree[3]],
  ["./read.js", tree[3]], ["@/theme", tree[5]], ["../../a.json", tree[6]], ["react", null], ["./missing", null],
])
  assert.strictEqual(resolveImport(spec, "src/feature/actions/write.ts", tree, false), file, spec);
for (const [spec, file] of [
  ["app.users", tree[8]], ["app.orders", tree[9]], [".models", tree[10]], ["..users", tree[8]], [".", tree[9]], ["json", null],
])
  assert.strictEqual(resolveImport(spec, "app/orders/views.py", tree, true), file, spec);
assert.strictEqual(submodule("from app.type import type as t"), "app.type.type");
assert.strictEqual(submodule("from . import models, views", "views"), ".views");
assert.strictEqual(submodule("import app.type"), null);
assert.strictEqual(snippet(ts, 9), "return this.storage.read(this.users);");
assert.strictEqual(snippet(ts, 7), "execute(): Record<string, string> {\n  this.late = this.count;\n  return this.storage.read(this.users);\n}");
assert.strictEqual(snippet(["def a(", "    b,", "):", "    return b", "", "c = 1"], 0), "def a(\n    b,\n):\n    return b");
assert.strictEqual(snippet(["class A:", ...Array(20).fill("    x")], 0).split("\n").length, 21);
const contracts = [
  ["  static run(\n    a: A,\n    b = '{',\n  ): B {\n    return 1;", "run(\n  a: A,\n  b = '{',\n): B"],
  ["export const add = (a: number): number => {\n  return a;", "const add = (a: number): number"],
  ["  read(): { a: string } {\n  }", "read(): { a: string }"],
  ["export interface P {\n  read(): A;\n}\nx", "interface P {\n  read(): A;\n}"],
  ["    async def run(\n        self,\n        a: A,\n    ) -> B:\n        pass", "async def run(\n    a: A,\n) -> B"],
  ["except A as e:\n    x", "except A as e"],
  ["        a: A,\n        b: B,\n    ) -> None:\n        self.a = a", "a: A"],
  ["        ids: dict[\n            str, int\n        ] = {},\n        b: B,\n    ):", "ids: dict[\n    str, int\n] = {}"],
  ["        **kw: Any) -> None:\n        pass", "**kw: Any"],
  ["    private readonly s: S,\n    b: B,\n  ) {\n    go();", "private readonly s: S"],
  ["  } catch (e) {\n    go(e);\n  }", "} catch (e)"],
  ["  const { a, b } = go();\n  x();", "const { a, b } = go()"],
  ["        a, b = go(1)\n        c = 2", "a, b = go(1)"],
  ["class A extends B implements C,\n  D {\n}", "class A extends B implements C,\n  D"],
  [
    "export class A {\n  private x: X;\n  constructor(private readonly s: S) {}\n\n  go(a: A): B {\n    if (a) {}\n  }\n  private no() {}\n}\ny",
    "class A\n  constructor(private readonly s: S)\n  go(a: A): B",
  ],
  ["const A = ({\n  a,\n  // the user's own\n  b = '',\n}) => {\n  const c = 1;", "const A = ({\n  a,\n  // the user's own\n  b = '',\n})"],
  ["def go(\n    a,  # the user's id (old\n    b: int = 4 // 2,\n) -> bool:\n    c = 1", "def go(\n    a,  # the user's id (old\n    b: int = 4 // 2,\n) -> bool"],
  ["function go(a /* it's a\n user's */, b = 'http://x') {\n  c();", "function go(a /* it's a\n user's */, b = 'http://x')"],
  ["class A:\n    n: int = 1  # it's\n    def go(self) -> B:\n        pass", "class A\n  n: int = 1  # it's\n  def go() -> B"],
  ["  #size: number;\n  b: B;", "#size: number"],
  [
    "class A:\n    n: int = 1\n    def __init__(self, u: U):\n        self.u = u\n    def _no(self):\n        pass\n    def go(self) -> B:\n        pass",
    "class A\n  n: int = 1\n  def __init__(u: U)\n  def go() -> B",
  ],
];
for (const [code, expected] of contracts) assert.strictEqual(contract(code.split("\n"), 0), expected);
for (const [text, folder] of [
  [" /Users/me/app/ ", "/Users/me/app"], ["'/Users/me/my app'", "/Users/me/my app"], ["C:\\code\\app", "C:/code/app"],
  ["~/app", null], ["code/app", null], ["/", null], ["", null],
])
  assert.strictEqual(cleanFolder(text), folder, text);
assert.strictEqual(editorUrl("vscode", "/Users/me/my app", "src/[id]/a#b.ts", 7), "vscode://file/Users/me/my%20app/src/%5Bid%5D/a%23b.ts:7");
assert.strictEqual(editorUrl("cursor", "C:/code", "a.ts", 1), "cursor://file/C:/code/a.ts:1");
assert.strictEqual(editorUrl("pycharm", "/code", "a&b.py", 3), "pycharm://open?file=/code/a%26b.py&line=3");
const split = [["L5", "R5"], ["R6"], ["L6", "R7"], ["L90", "R91"], ["L91"], ["L92"]].map((row) => row.map((a) => `diff-1${a}`));
assert.deepStrictEqual(split.map((_, i) => newLine(split, i)), [5, 6, 7, 91, 92, 92]);
assert.strictEqual(newLine([["diff-1L1"], ["diff-1R1"]], 0), 1);
assert.strictEqual(newLine([["diff-1L1"]], 0), null);
console.log("ok");
