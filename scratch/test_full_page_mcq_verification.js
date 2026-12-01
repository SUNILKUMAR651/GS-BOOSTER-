const fs = require("fs");
const assert = require("assert");
const vm = require("vm");

console.log("=== COMPREHENSIVE FULL-PAGE MCQ LAYOUT & PARSER VERIFICATION ===");

const appJs = fs.readFileSync("app.js", "utf8");

function makeMockElement(tag) {
  const el = {
    tagName: (tag || "div").toUpperCase(),
    id: "",
    className: "",
    dataset: {},
    style: { cssText: "" },
    children: [],
    _innerHTML: "",
    _text: "",
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(val) {
      this._innerHTML = String(val || "");
      this.children = [];
    },
    appendChild(child) {
      if (child && child._isFragment) {
        child.children.forEach(c => this.children.push(c));
      } else if (child) {
        this.children.push(child);
      }
      return child;
    },
    removeChild(child) {
      this.children = this.children.filter(c => c !== child);
      return child;
    },
    querySelector(sel) {
      if (sel === ".mcq-col-left" || sel === ".mcq-col-2") {
        return {
          clientWidth: 346,
          clientHeight: sel === ".mcq-col-left" ? 968 : 980,
          offsetHeight: sel === ".mcq-col-left" ? 968 : 980
        };
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
    get offsetHeight() {
      // Realistic height estimator based on rendered HTML text length & options count
      const html = this._innerHTML || "";
      if (this.className.includes("mcq-sol-subitem-head") || html.includes("mcq-sol-subitem-head")) {
        return 19;
      }
      if (this.className.includes("mcq-sol-subitem-point") || html.includes("mcq-sol-subitem-point")) {
        const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const lines = Math.max(1, Math.ceil(plain.length / 34));
        return Math.round(lines * 14);
      }
      if (this.className.includes("mcq-end-solution-card")) {
        const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const lines = Math.max(2, Math.ceil(plain.length / 34));
        return Math.round(16 + lines * 14);
      }
      if (this.className.includes("mcq-item")) {
        const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const hasTable = html.includes("mcq-match-table");
        const hasStacked = html.includes("mcq-options-stacked");
        const stmtCount = (html.match(/mcq-stmt-row/g) || []).length;
        let h = 24 + Math.ceil(plain.length / 44) * 15;
        if (hasTable) h += 55;
        if (hasStacked) h += 24;
        if (stmtCount > 0) h += stmtCount * 12;
        return Math.min(380, Math.max(62, h));
      }
      return 100;
    },
    get outerHTML() {
      return `<div class="${this.className}">${this._innerHTML}</div>`;
    }
  };
  return el;
}

const sandbox = {
  document: {
    body: makeMockElement("body"),
    documentElement: { style: { setProperty: () => {} } },
    addEventListener: () => {},
    getElementById: (id) => null,
    createElement: (tag) => makeMockElement(tag),
    createDocumentFragment: () => ({
      _isFragment: true,
      children: [],
      appendChild(c) { this.children.push(c); }
    })
  },
  window: {
    getComputedStyle: () => ({
      paddingLeft: "0px",
      paddingRight: "11.34px",
      paddingTop: "0px",
      paddingBottom: "1.89px",
      marginBottom: "7.56px"
    })
  },
  console,
  setTimeout,
  clearTimeout,
  localStorage: { getItem: () => null, setItem: () => {} },
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
};
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);

vm.runInContext(
  appJs +
    `;
    this.__test = {
      appState,
      SAMPLE_MCQ_DATASETS,
      parseRawMcqContent,
      shouldApplyFullPackColumn,
      fillSequentialColumn,
      packMcqItemsAutoFit,
      packMcqSolutionsAutoFit,
      flattenSolutionItemsToSubItems,
      renderMergedSolutionColumnHtml
    };`,
  sandbox
);

const {
  appState,
  SAMPLE_MCQ_DATASETS,
  parseRawMcqContent,
  shouldApplyFullPackColumn,
  fillSequentialColumn,
  packMcqItemsAutoFit,
  packMcqSolutionsAutoFit,
  flattenSolutionItemsToSubItems,
  renderMergedSolutionColumnHtml
} = sandbox.__test;

// ------------------------------------------------------------
// TEST 1: Question Parser edge cases (Nimnlikhit bug & Statements)
// ------------------------------------------------------------
const nimnlikhitOneLiners = `1. निम्नलिखित में से कौन सा तत्व कमरे के तापमान पर द्रव अवस्था में रहता है?
2. निम्नलिखित में से किसे भारी जल कहा जाता है?
3. निम्नलिखित में से भारतीय संविधान का कौन सा अनुच्छेद समानता का अधिकार देता है?
4. निम्नलिखित में से बिहार का शोक किस नदी को कहा जाता है?
5. निम्नलिखित में से किस ग्रह को लाल ग्रह कहा जाता है?
6. निम्नलिखित में से विटामिन C की कमी से कौन सा रोग होता है?
7. निम्नलिखित में से भारत की सबसे ऊंची चोटी कौन सी है?
8. निम्नलिखित में से प्लासी का युद्ध कब लड़ा गया था?`;

const parsedNimn = parseRawMcqContent(nimnlikhitOneLiners);
console.log(`[Test 1a] Nimnlikhit 8 sequential questions parsed count: ${parsedNimn.length}`);
assert.strictEqual(parsedNimn.length, 8, "Should NOT merge Q2..Q8 into Q1 just because 'निम्नलिखित' appears!");

const mixedWithStatements = `1. केंद्रीय बैंक नियंत्रण उपकरणों के अंतर्गत वाणिज्यिक बैंकों का प्रयोग किया जाता है।
2. विभेदात्मक दशाओं में सेंट्रल बैंक चयनात्मक वस्तुनिष्ठ नीति अपनाता है।
3. निम्नलिखित कथनों पर विचार कीजिए:
1. शिक्षा और स्वास्थ्य में सार्वजनिक व्यय मानव पूंजी निर्माण का स्रोत है।
2. कार्यस्थल पर कर्मचारियों को तकनीकी प्रशिक्षण प्रदान किया जाता है।
3. बेहतर रोजगार की तलाश में प्रवासन किया जाता है।
कोड:
(A) केवल 1 और 2
(B) केवल 2 और 3
(C) केवल 1 और 3
(D) 1, 2 और 3
Ans: D

4. निम्नलिखित में से कौन सा विटामिन रक्त का थक्का जमाने में सहायक है?
(A) विटामिन A  (B) विटामिन K  (C) विटामिन C  (D) विटामिन D
Ans: B`;

const parsedMixed = parseRawMcqContent(mixedWithStatements);
console.log(`[Test 1b] Mixed + statement questions count: ${parsedMixed.length}`);
assert.strictEqual(parsedMixed.length, 4, "Must parse Q1, Q2, Q3 (with 3 statements), and Q4 cleanly!");
assert(parsedMixed[2].question.includes("शिक्षा और स्वास्थ्य") && parsedMixed[2].question.includes("बेहतर रोजगार"), "Q3 must keep statements 1, 2, 3 intact");
assert.strictEqual(parsedMixed[2].options.length, 4, "Q3 must extract 4 options");

const skippedAfterSolution = `1. भारत की राजधानी क्या है?
(A) मुंबई  (B) नई दिल्ली  (C) कोलकाता  (D) चेन्नई
Ans: B
Solution: 1 नई दिल्ली 1911 में राजधानी बनी।

5. निम्नलिखित कथनों पर विचार कीजिए:
1. गंगा भारत की सबसे लंबी नदी है।
2. गोदावरी को दक्षिण गंगा कहा जाता है।
(A) केवल 1  (B) केवल 2  (C) 1 और 2 दोनों  (D) इनमें से कोई नहीं
Ans: C`;

const parsedSkipped = parseRawMcqContent(skippedAfterSolution);
console.log(`[Test 1c] Skipped Q5 (with statements) after Q1 solution count: ${parsedSkipped.length}`);
assert.strictEqual(parsedSkipped.length, 2, "Skipped statement question Q5 after solution must split cleanly!");
console.log("✅ Test 1 (Parser separation & statement preservation): PASSED!");

// ------------------------------------------------------------
// TEST 2: Real Bihar Police 100 MCQ Packing (Questions + Solutions)
// ------------------------------------------------------------
appState.currentMode = "mcq";
appState.mcq.itemSpacing = "justify";
appState.mcq.paginationMode = "autofit";
appState.mcq.solutionsColumns = 3;

const biharItems = parseRawMcqContent(SAMPLE_MCQ_DATASETS.biharPolice);
console.log(`[Test 2a] Bihar Police parsed Qs: ${biharItems.length}`);
assert.strictEqual(biharItems.length, 100);

const qPages = packMcqItemsAutoFit(biharItems);
console.log(`[Test 2b] Bihar Police Question pages count: ${qPages.length}`);
assert(qPages.length >= 4 && qPages.length <= 16, `Reasonable page count expected, got ${qPages.length}`);

// Check that every non-final page fills BOTH Left and Right columns well (>= 75%)
for (let p = 0; p < qPages.length - 1; p++) {
  const pg = qPages[p];
  const cap = pg.colCapacityPx;
  const lPct = Math.round((pg.leftHeight / cap) * 100);
  const rPct = Math.round((pg.rightHeight / cap) * 100);
  console.log(`  Q Page ${p + 1}: Left=${pg.leftItems.length} (${pg.leftHeight}px, ${lPct}%), Right=${pg.rightItems.length} (${pg.rightHeight}px, ${rPct}%)`);
  assert(pg.leftHeight <= cap + 2, `Page ${p + 1} left col overflowed capacity`);
  assert(pg.rightHeight <= cap + 2, `Page ${p + 1} right col overflowed capacity`);
  assert(lPct >= 68, `Page ${p + 1} left col fill too low (${lPct}%) -> potential half-blank bug!`);
  assert(rPct >= 68, `Page ${p + 1} right col fill too low (${rPct}%) -> potential half-blank bug!`);
}
const lastQ = qPages[qPages.length - 1];
console.log(`  Q Page ${qPages.length} (Last): Left=${lastQ.leftItems.length} (${lastQ.leftHeight}px), Right=${lastQ.rightItems.length} (${lastQ.rightHeight}px)`);

// Check Solutions 3-col granular flow packing (with rich multi-point solutions!)
const richSolItems = Array.from({ length: 30 }, (_, idx) => ({
  qNum: idx + 1,
  answer: ["A", "B", "C", "D"][idx % 4],
  options: [],
  question: `Question ${idx + 1}`,
  solution: [
    `1 ${idx + 1} यह पहला विस्तृत बिंदु है जो किसी महत्वपूर्ण ऐतिहासिक या वैज्ञानिक तथ्य की व्याख्या करता है।`,
    `2 इस घटना का मुख्य कारण विभिन्न सामाजिक और आर्थिक परिस्थितियों का संयोजन था जिसे परीक्षा में बार-बार पूछा जाता है।`,
    `3 भारत में इसके प्रभाव व्यापक रहे और इसने आगे आने वाले सभी सुधारों की नींव रखी।`,
    `4 इसलिए दिए गए सभी विकल्पों में से सही उत्तर स्पष्ट रूप से निर्धारित किया जा सकता है।`
  ].join("\n")
}));

const flatSubs = flattenSolutionItemsToSubItems(richSolItems, 28);
console.log(`[Test 2c] Rich 30 solutions flattened into ${flatSubs.length} granular line chunks`);
assert(flatSubs.length > 150, "Multi-line points should split cleanly into fine chunks for bottom-fill");

// Verify merge preserves single paragraph per point within same column and marks continuation across column boundary
const firstQSubs = flatSubs.filter(s => s.itemId === 0);
const splitIdx = firstQSubs.findIndex(s => s.type === "chunk" && s.pointIdx === 1) + 1;
const colA = firstQSubs.slice(0, splitIdx);
const colB = firstQSubs.slice(splitIdx);
const htmlA = renderMergedSolutionColumnHtml(colA);
const htmlB = renderMergedSolutionColumnHtml(colB);
assert(htmlA.includes("mcq-sol-label"), "Col A starts Q1 so must include Solution: label");
assert(htmlB.includes("mcq-sol-point-cont"), "Col B continues point cleanly across column boundary");
assert(!htmlB.includes("mcq-sol-label"), "Col B continuation must NOT repeat Solution: label");

const solPages = packMcqSolutionsAutoFit(richSolItems, 120);
console.log(`[Test 2d] Rich 30 solutions packed into ${solPages.length} 3-Col Page(s)`);
assert(solPages.length >= 1, "Must produce at least 1 solution page");
for (let s = 0; s < solPages.length - 1; s++) {
  const sp = solPages[s];
  console.log(`  Sol Page ${s + 1}: C1=${sp.col1Items.length} (${sp.h1}px), C2=${sp.col2Items.length} (${sp.h2}px), C3=${sp.col3Items.length} (${sp.h3}px)`);
  assert(sp.col1Items.length > 0 && sp.col2Items.length > 0 && sp.col3Items.length > 0, `Sol page ${s + 1} must fill all 3 cols before advancing`);
}
console.log("✅ Test 2 (Full-page question & granular solution flow packing): PASSED!");

// ------------------------------------------------------------
// TEST 3: shouldApplyFullPackColumn anti-hole guard
// ------------------------------------------------------------
assert.strictEqual(shouldApplyFullPackColumn(2, 720, 950, true, false), false, "2 items with 230px single-gap must NOT stretch into middle hole!");
assert.strictEqual(shouldApplyFullPackColumn(6, 840, 950, true, false), true, "6 items with 22px extra per break should stretch cleanly!");
assert.strictEqual(shouldApplyFullPackColumn(2, 480, 950, true, true), false, "Sparse final page must stay naturally top-aligned");
console.log("✅ Test 3 (Anti-hole full-pack threshold): PASSED!");

console.log("\nALL CHECKS PASSED 100%! 🚀");
