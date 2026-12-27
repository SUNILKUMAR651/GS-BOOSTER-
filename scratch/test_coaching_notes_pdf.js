const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const rootDir = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");
const css = fs.readFileSync(path.join(rootDir, "styles.css"), "utf8");
const appJs = fs.readFileSync(path.join(rootDir, "app.js"), "utf8");

// 1. Verify HTML IDs and CSS classes
const requiredIds = [
  "btn-apply-coaching-theme",
  "select-book-layout-theme",
  "select-book-footer-style",
  "check-book-show-header-center",
  "check-book-cover-enabled",
  "input-cover-institute",
  "input-cover-sublabel",
  "input-cover-class",
  "input-cover-subject",
  "input-cover-tagline",
  "input-cover-features",
  "input-cover-dir1-name",
  "input-cover-dir1-phone",
  "input-cover-dir2-name",
  "input-cover-dir2-phone",
  "input-cover-director-photo",
  "btn-cover-clear-photo"
];
for (const id of requiredIds) {
  assert(html.includes(`id="${id}"`), `Missing HTML id="${id}"`);
}
assert(html.includes('data-book-preset="coaching_history"'), "Missing coaching_history preset button");
assert(html.includes('value="navy"'), "Missing navy pillTheme option");
assert(html.includes('value="★"'), "Missing star bulletStyle option");
assert(html.includes('id="edupublish-auth-inline"'), "Inline auth script must remain untouched!");

const requiredCss = [
  ".book-sheet.theme-coaching-classic",
  ".book-section-pill",
  ".book-subhead-navy",
  ".book-qa-objective",
  ".book-qa-subjective",
  ".book-footer-pagenum-right",
  ".book-data-table",
  ".a4-coaching-cover-sheet",
  ".coaching-cover-canvas",
  ".coaching-cover-contact-card"
];
for (const sel of requiredCss) {
  assert(css.includes(sel), `Missing CSS selector ${sel}`);
}
console.log("✅ 1. HTML controls, inline auth guard & CSS rules verified!");

// 2. Load app.js in a minimal DOM mock sandbox to exercise parser & renderers
function makeEl(tag) {
  return {
    tagName: String(tag || "div").toUpperCase(),
    className: "",
    innerHTML: "",
    textContent: "",
    dataset: {},
    style: { setProperty() {} },
    children: [],
    classList: {
      _set: new Set(),
      add(...cls) { cls.forEach((c) => this._set.add(c)); },
      remove(...cls) { cls.forEach((c) => this._set.delete(c)); },
      contains(c) { return this._set.has(c); }
    },
    appendChild(child) { this.children.push(child); return child; },
    querySelector(sel) {
      if (sel.startsWith("#book-col-left-")) return makeEl("div");
      if (sel.startsWith("#book-col-right-")) return makeEl("div");
      return null;
    }
  };
}

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  window: { addEventListener() {}, location: { href: "http://localhost/" } },
  navigator: {},
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  document: {
    readyState: "loading",
    addEventListener() {},
    createElement: (tag) => makeEl(tag),
    getElementById: () => null,
    querySelectorAll: () => [],
    documentElement: { style: { setProperty() {} } },
    body: { appendChild() {} }
  }
};
vm.createContext(sandbox);

// Extract needed functions & constants safely via regex check + eval
const evalSnippet = [
  "const escapeHtml = (s) => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');",
  "const applySearchHighlightToHtml = (h) => h;",
  "const buildWatermarkHtml = () => '<div class=\"wm\"></div>';",
  "const shouldApplyFullPackColumn = () => false;",
  "const formatScienceFormulas = (t) => t;",
  "const SAMPLE_BOOK_DATASET = '';",
  "let appState = { autoFormatFormulas: false, searchQuery: '', instituteLogo: '', book: { layoutTheme: 'coaching-classic', pillTheme: 'navy', bulletStyle: '★', colDivider: 'none', outerFrame: 'single', showHeaderCenter: false, footerStyle: 'pagenum-right', className: 'Class10th', subjectName: 'HISTORY', chapterTitle: '1. यूरोप में राष्ट्रवाद', headerBgColor: '#0c1854', inlineImages: {}, coverPoster: { enabled: true, instituteName: 'Divya Jyoti', subLabel: 'Coaching', tagline: 'Learn... Practice... Excel...', className: 'Class - 10', subjectName: 'Social Science', features: 'Concept Clarity, Regular Test, Expert Guidance, 100% Success', director1Name: 'Sharma Jee', director1Phone: 'Mo- 9931922883', director2Name: 'Bhola Jee', director2Phone: 'Mob- 7856094083', directorPhoto: '' } } };"
].join("\n");
vm.runInContext(evalSnippet, sandbox);

function extractBetween(startMarker, endMarker) {
  const s = appJs.indexOf(startMarker);
  assert(s !== -1, `Could not find start marker: ${startMarker}`);
  const e = appJs.indexOf(endMarker, s);
  assert(e !== -1, `Could not find end marker: ${endMarker}`);
  return appJs.slice(s, e);
}

vm.runInContext(extractBetween("const SAMPLE_BOOK_DATASETS = {", "polity: {").trim() + "};", sandbox);
vm.runInContext(extractBetween("const BOOK_SUBHEAD_COLORS =", "function formatBookInlineText("), sandbox);
vm.runInContext(extractBetween("function formatBookInlineText(", "function resolveBookImageSrc("), sandbox);
vm.runInContext(extractBetween("function parseRawBookContent(", "function packBookItemsAutoFit("), sandbox);
vm.runInContext(extractBetween("function createCoachingCoverPosterElement(", "const BOOK_SUBHEAD_COLORS ="), sandbox);

const preset = vm.runInContext("SAMPLE_BOOK_DATASETS.coaching_history", sandbox);
assert(preset && preset.layoutTheme === "coaching-classic", "coaching_history preset missing or wrong theme");

const items = sandbox.parseRawBookContent(preset.content);
const ribbons = items.filter((it) => it.type === "sub_pill" && it.isRibbon);
const bullets = items.filter((it) => it.type === "bullet_item");
const tables = items.filter((it) => it.type === "table_block");
const sections = items.filter((it) => it.type === "section_pill");
const objQas = items.filter((it) => it.type === "qa_item" && it.qaKind === "objective");
const subjQas = items.filter((it) => it.type === "qa_item" && it.qaKind === "subjective");

assert(ribbons.length >= 4, `Expected >=4 ⇒ ribbons, got ${ribbons.length}`);
assert(bullets.length >= 8, `Expected >=8 ★ bullets, got ${bullets.length}`);
assert.strictEqual(tables.length, 1, `Expected 1 table_block, got ${tables.length}`);
assert.strictEqual(tables[0].headers.length, 3, "Expected 3 table headers");
assert.strictEqual(tables[0].rows.length, 4, "Expected 4 table rows");
assert.strictEqual(sections.length, 3, `Expected 3 section_pill items (Obj/Short/Long), got ${sections.length}`);
assert(objQas.length >= 5, `Expected >=5 objective QAs, got ${objQas.length}`);
assert(subjQas.length >= 3, `Expected >=3 subjective QAs, got ${subjQas.length}`);

console.log(`✅ 2. Parser verified: ${ribbons.length} ribbons, ${bullets.length} bullets, ${tables.length} table (${tables[0].rows.length} rows), ${sections.length} section pills, ${objQas.length} objective QAs, ${subjQas.length} subjective QAs!`);

// 3. Verify rendered DOM outputs
const secEl = sandbox.createBookDomElement(sections[0]);
assert(secEl.innerHTML.includes("book-section-pill"), "section_pill class missing in DOM");
const tblEl = sandbox.createBookDomElement(tables[0]);
assert(tblEl.innerHTML.includes("<table class=\"book-data-table\">"), "table_block HTML missing");
const objEl = sandbox.createBookDomElement(objQas[0]);
assert(objEl.className.includes("book-qa-objective"), "objective QA class missing");
const subjEl = sandbox.createBookDomElement(subjQas[0]);
assert(subjEl.className.includes("book-qa-subjective"), "subjective QA class missing");

const pageEl = sandbox.createBookA4PageElement({ leftItems: [], rightItems: [] }, 2, 1, true, items, 0);
assert(pageEl.className.includes("theme-coaching-classic"), "theme-coaching-classic class missing on sheet");
assert(pageEl.innerHTML.includes("book-footer-pagenum-right"), "pagenum-right footer missing");
assert(!pageEl.innerHTML.includes("book-header-center"), "Center badge should be hidden when showHeaderCenter=false");

const coverEl = sandbox.createCoachingCoverPosterElement(sandbox.eval ? null : vm.runInContext("appState.book.coverPoster", sandbox));
assert(coverEl.className.includes("a4-coaching-cover-sheet"), "Cover sheet class missing");
assert(coverEl.innerHTML.includes("Divya Jyoti"), "Cover institute missing");
assert(coverEl.innerHTML.includes("Social Science"), "Cover subject missing");
assert(coverEl.innerHTML.includes("Sharma Jee"), "Director card missing");
assert(coverEl.innerHTML.includes("Bhola Jee"), "Co-director card missing");
console.log("✅ 3. Rendered DOM for Cover Poster, Coaching Classic Sheet, Table, Ribbons, Section Pills & Q&As verified 100%!");
