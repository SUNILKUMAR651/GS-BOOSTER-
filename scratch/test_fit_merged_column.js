const fs = require("fs");
const assert = require("assert");
const vm = require("vm");

const appJs = fs.readFileSync("app.js", "utf8");

function makeSandbox() {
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
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: () => {}
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(
    appJs + "; this.fn = { fitMergedSolutionColumn, flattenSolutionItemsToSubItems, renderMergedSolutionColumnHtml };",
    sb
  );
  return sb.fn;
}

const { fitMergedSolutionColumn, flattenSolutionItemsToSubItems, renderMergedSolutionColumnHtml } = makeSandbox();

// Case A: Mock sandbox with real-height simulation where merged text saves 1 line, triggering top-up!
const sampleItems = [{
  qNum: 1,
  answer: "B",
  solution: "1 यह एक महत्वपूर्ण प्रश्न का पहला विस्तार से समझाया गया बिंदु है जो नीचे तक जाएगा।\n2 दूसरा छोटा बिंदु यहाँ समाप्त होता है।\n3 तीसरा बिंदु भी जुड़ सकता है।"
}];
const subItems = flattenSolutionItemsToSubItems(sampleItems, 28);
const heights = subItems.map(s => (s.type === "head" ? 18 : 28)); // overestimate unmerged height

function makeMockColEl(pxPerBlock, clientH, useRect = false) {
  return {
    _html: "",
    clientHeight: clientH,
    set innerHTML(v) { this._html = v; },
    get innerHTML() { return this._html; },
    get _contentHeight() {
      if (!this._html) return 0;
      const count = (this._html.match(/class="mcq-sol-subitem/g) || []).length;
      return count * pxPerBlock;
    },
    get offsetHeight() {
      // Stretched flex columns keep offsetHeight === clientHeight even when overflowing or half-empty
      return useRect ? this.clientHeight : this._contentHeight;
    },
    get scrollHeight() {
      return Math.max(this.clientHeight, this._contentHeight);
    },
    get lastElementChild() {
      if (!useRect || !this._html) return null;
      return { getBoundingClientRect: () => ({ bottom: 100 + this._contentHeight }) };
    },
    getBoundingClientRect() {
      return { top: 100, bottom: 100 + this.clientHeight };
    }
  };
}

const mockColTopUp = makeMockColEl(16, 58, true);
const resTopUp = fitMergedSolutionColumn(subItems, heights, 0, 50, mockColTopUp, true);
assert(resTopUp.nextIdx > 2, `Expected top-up to pull extra merged items (got nextIdx=${resTopUp.nextIdx})`);
assert(resTopUp.usedHeight <= 50, `Expected <= 50px after top-up, got ${resTopUp.usedHeight}`);
console.log("✅ fitMergedSolutionColumn Top-Up branch verified: nextIdx =", resTopUp.nextIdx, "usedHeight =", resTopUp.usedHeight);

// Case B: Simulate merged wrapping overflowing safeCapacityPx -> must trim back cleanly!
const mockColTrim = makeMockColEl(35, 68, false);
const resTrim = fitMergedSolutionColumn(subItems, heights, 0, 60, mockColTrim, true);
assert(resTrim.usedHeight <= 60, `Expected trim to bring height <= 60px, got ${resTrim.usedHeight}`);
assert.strictEqual(resTrim.colSubItems.length, 1);
console.log("✅ fitMergedSolutionColumn Trim branch verified: colSubItems =", resTrim.colSubItems.length, "usedHeight =", resTrim.usedHeight);

// Case C: Stretched flex column where contentHeight (64px) exceeds safeCapacityPx (60px) even though <= clientHeight (68px) -> must still trim!
const mockStretchedTrim = makeMockColEl(32, 68, true);
const resStretched = fitMergedSolutionColumn(subItems, heights, 0, 60, mockStretchedTrim, true);
assert(resStretched.usedHeight <= 60, `Expected stretched-flex trim <= 60px, got ${resStretched.usedHeight}`);
assert.strictEqual(resStretched.colSubItems.length, 1);
console.log("✅ fitMergedSolutionColumn Stretched-Flex safeCapacityPx Trim verified: usedHeight =", resStretched.usedHeight);
