const fs = require("fs");
const assert = require("assert");
const vm = require("vm");

const appJs = fs.readFileSync("app.js", "utf8");
const html = fs.readFileSync("index.html", "utf8");
const css = fs.readFileSync("styles.css", "utf8");

// 1. Check UI elements in index.html & CSS rules in styles.css
for (const id of [
  "input-mcq-page1-banner-file",
  "btn-remove-mcq-page1-banner",
  "wrapper-mcq-page1-banner-preview",
  "img-mcq-page1-banner-preview",
  "input-mcq-page1-banner-height",
  "val-mcq-page1-banner-height",
  "check-mcq-page1-banner-hide-header"
]) {
  assert(html.includes(`id="${id}"`), `Missing HTML element #${id}`);
}
assert(css.includes(".mcq-page1-cover-banner"), "Missing .mcq-page1-cover-banner CSS");
console.log("✅ 1. index.html controls & styles.css rules verified!");

function makeMeasureSandbox() {
  return {
    id: "gs-measure-sandbox",
    style: { cssText: "" },
    children: [],
    _html: "",
    set innerHTML(v) {
      this._html = String(v || "");
      if (!this._html) this.children = [];
    },
    get innerHTML() { return this._html; },
    appendChild(node) {
      if (node && node._isFrag) {
        this.children.push(...node.children);
      } else if (node) {
        this.children.push(node);
      }
    }
  };
}

function makeFakeElement(tag) {
  let _html = "";
  const el = {
    tagName: (tag || "DIV").toUpperCase(),
    className: "",
    dataset: {},
    style: { cssText: "" },
    children: [],
    get offsetHeight() { return String(this.className || "").includes("a4-sheet") ? 1122 : 85; },
    clientHeight: 85,
    clientWidth: 345,
    set innerHTML(v) { _html = String(v || ""); },
    get innerHTML() { return _html; },
    appendChild(ch) { this.children.push(ch); return ch; },
    querySelector(sel) {
      if (sel === ".mcq-col-left" || sel === ".mcq-col-right") {
        // Simulate real browser A4 vertical allocation on Page 1 (with banner) vs Page 2 (without banner)
        const hasBanner = _html.includes("mcq-page1-cover-banner");
        const hasStdHeader = _html.includes("mcq-header-box");
        const h = hasBanner ? (hasStdHeader ? 580 : 640) : 955;
        return {
          clientWidth: 345,
          clientHeight: h,
          offsetHeight: h,
          scrollHeight: h
        };
      }
      if (sel === ".mcq-page1-cover-banner img") {
        return _html.includes("mcq-page1-cover-banner") ? { offsetHeight: 295 } : null;
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === ".mcq-inpage-banner img") return [];
      return [];
    }
  };
  return el;
}

const sbBox = makeMeasureSandbox();
const sb = {
  document: {
    body: { appendChild: () => {} },
    addEventListener: () => {},
    documentElement: { style: { setProperty: () => {} } },
    getElementById: (id) => (id === "gs-measure-sandbox" ? sbBox : null),
    createElement: (t) => makeFakeElement(t),
    createDocumentFragment: () => ({ _isFrag: true, children: [], appendChild(c) { this.children.push(c); } })
  },
  window: {
    getComputedStyle: () => ({ paddingLeft: "0", paddingRight: "11", paddingTop: "0", paddingBottom: "2" })
  },
  console,
  setTimeout,
  clearTimeout,
  localStorage: { getItem: () => null, setItem: () => {} },
  fetch: () => {}
};
sb.window.document = sb.document;
vm.createContext(sb);
vm.runInContext(
  appJs + `; this._api = { appState, packMcqItemsAutoFit, createMcqA4PageElement, getEffectivePage1CoverBannerMm };`,
  sb
);
// Override measureSandbox offsetHeight probe behavior cleanly
const api = sb._api;

const sample40 = Array.from({ length: 40 }, (_, i) => ({
  qNum: i + 1,
  question: `प्रश्न ${i + 1}: निम्नलिखित कथनों पर विचार करें?`,
  options: [
    { label: "A", text: "पहला" },
    { label: "B", text: "दूसरा" },
    { label: "C", text: "तीसरा" },
    { label: "D", text: "चौथा" }
  ],
  answer: "A",
  solution: ""
}));

api.appState.mcq.startingPageNumber = 99;
api.appState.mcq.paginationMode = "autofit";
api.appState.mcq.page1CoverBanner = "data:image/png;base64,TESTBANNER123";
api.appState.mcq.page1CoverBannerHeightMm = 82;
api.appState.mcq.page1CoverBannerWidth = 900;
api.appState.mcq.page1CoverBannerHeightPx = 380;
api.appState.mcq.page1CoverHideHeader = true;

const pages = api.packMcqItemsAutoFit(sample40);
assert(pages.length >= 2, "Must span at least 2 pages");
assert.strictEqual(pages[0].isFirstPage, true, "First chunk must mark isFirstPage=true");
assert.strictEqual(pages[1].isFirstPage, false, "Second chunk must mark isFirstPage=false");
assert(pages[0].colCapacityPx < pages[1].colCapacityPx, `Page 1 capacity (${pages[0].colCapacityPx}) must be smaller than Page 2 capacity (${pages[1].colCapacityPx}) when Page-1 Cover Banner is active!`);
assert(
  (pages[0].leftItems.length + pages[0].rightItems.length) < (pages[1].leftItems.length + pages[1].rightItems.length),
  "Page 1 with Cover Banner should hold fewer questions than full-height Page 2!"
);
console.log(
  `✅ 2. Page-1 capacity (${pages[0].colCapacityPx}px, ${pages[0].leftItems.length + pages[0].rightItems.length} Qs) vs Page-2 capacity (${pages[1].colCapacityPx}px, ${pages[1].leftItems.length + pages[1].rightItems.length} Qs) verified!`
);

// Render Page 1 vs Page 2 even when startingPageNumber is 99!
const p1El = api.createMcqA4PageElement(pages[0], 99, pages.length, false, sample40, false, "");
const p2El = api.createMcqA4PageElement(pages[1], 100, pages.length, false, sample40, false, "");

assert(p1El.innerHTML.includes("mcq-page1-cover-banner"), "Page 1 must render .mcq-page1-cover-banner");
assert(p1El.innerHTML.includes("TESTBANNER123"), "Page 1 must embed banner image");
assert(!p1El.innerHTML.includes("mcq-header-box"), "Page 1 hides standard SET header bar when page1CoverHideHeader=true");
assert(!p2El.innerHTML.includes("mcq-page1-cover-banner"), "Page 2 must NOT repeat Page-1 Cover Banner");
assert(p2El.innerHTML.includes("mcq-header-box"), "Page 2 keeps standard SET header bar normally");

// Verify toggle off shows standard SET header below Page-1 Cover Banner
api.appState.mcq.page1CoverHideHeader = false;
const p1BothEl = api.createMcqA4PageElement(pages[0], 99, pages.length, false, sample40, false, "");
assert(p1BothEl.innerHTML.includes("mcq-page1-cover-banner") && p1BothEl.innerHTML.includes("mcq-header-box"), "When page1CoverHideHeader=false, Page 1 shows both banner and header");

console.log("✅ 3. Page 1 Cover Banner + Questions below (with startingPageNumber=99 & header toggle) verified!");
