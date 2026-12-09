const fs = require("fs");
const assert = require("assert");
const vm = require("vm");

// 1. Validate vercel.json syntax and headers
const vercelCfg = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
assert(Array.isArray(vercelCfg.headers) && vercelCfg.headers.length >= 4, "vercel.json must configure no-cache revalidation headers");
const srcs = vercelCfg.headers.map(h => h.source);
for (const reqPath of ["/", "/index.html", "/app.js", "/styles.css"]) {
  assert(srcs.includes(reqPath), `Missing Cache-Control rule for ${reqPath}`);
}
console.log("✅ vercel.json valid and covers /, /index.html, /app.js, /styles.css");

// 2. Validate index.html cache-busting query params
const html = fs.readFileSync("index.html", "utf8");
assert(html.includes('href="styles.css?v='), "styles.css missing ?v= cache-buster");
assert(html.includes('src="app.js?v='), "app.js missing ?v= cache-buster");
console.log("✅ index.html cache-busting query params present");

// 3. Verify loadSavedSettings one-time migration from legacy v1 localStorage
const appJs = fs.readFileSync("app.js", "utf8");
const legacyPayload = JSON.stringify({
  paginationMode: "manual",
  mcq: {
    paginationMode: "manual",
    itemsPerPage: 6,
    itemSpacing: "relaxed",
    showSolutions: false,
    examTitle: "General Science MCQ Test"
  }
});

let stored = { GS_POINTER_SETTINGS_V1: legacyPayload };
const sb = {
  document: {
    addEventListener: () => {},
    documentElement: { style: { setProperty: () => {} } },
    getElementById: () => null,
    createElement: () => ({ style: {}, appendChild: () => {}, children: [] })
  },
  window: {},
  console,
  setTimeout,
  clearTimeout,
  localStorage: {
    getItem: (k) => (k in stored ? stored[k] : null),
    setItem: (k, v) => { stored[k] = v; }
  },
  fetch: () => {}
};
sb.window = sb;
vm.createContext(sb);
vm.runInContext(
  appJs + "; this._out = { loadSavedSettings, getState: () => appState };",
  sb
);

const ok1 = sb._out.loadSavedSettings();
assert.strictEqual(ok1, true);
const migrated = sb._out.getState();
assert.strictEqual(migrated._layoutSchemaVersion, 2);
assert.strictEqual(migrated.paginationMode, "autofit");
assert.strictEqual(migrated.mcq.paginationMode, "autofit");
assert.strictEqual(migrated.mcq.itemSpacing, "justify");
assert.strictEqual(migrated.mcq.showSolutions, "hide");
assert.strictEqual(migrated.mcq.examTitle, "General Science MCQ Test");
console.log("✅ Legacy v1 localStorage migrated cleanly to autofit + schema v2 while keeping user examTitle");

// 4. Verify v2 explicit manual choice is preserved after migration!
const persisted = JSON.parse(stored.GS_POINTER_SETTINGS_V1);
persisted.mcq.paginationMode = "manual";
stored.GS_POINTER_SETTINGS_V1 = JSON.stringify(persisted);
sb._out.loadSavedSettings();
assert.strictEqual(sb._out.getState().mcq.paginationMode, "manual");
console.log("✅ Explicit v2 user preference preserved on subsequent loads");
