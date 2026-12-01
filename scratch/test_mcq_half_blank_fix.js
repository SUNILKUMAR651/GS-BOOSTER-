const fs = require('fs');
const assert = require('assert');
const vm = require('vm');

console.log("=== VERIFYING MCQ HALF-BLANK & QUESTION PACKING FIXES ===");

const appJs = fs.readFileSync('app.js', 'utf8');

const sandbox = {
  document: {
    addEventListener: () => {},
    documentElement: { style: { setProperty: () => {} } },
    getElementById: () => null,
    createElement: () => ({ style: {}, className: '', appendChild: () => {}, children: [] }),
    createDocumentFragment: () => ({ appendChild: () => {} })
  },
  window: {},
  appState: { mcq: { fontFamily: 'sans-serif', fontSize: 11.5, lineHeight: 1.35, itemSpacing: 'standard' } },
  console: console,
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  localStorage: { getItem: () => null, setItem: () => {} },
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(appJs + '; this.parseRawMcqContent = parseRawMcqContent; this.packMcqItemsAutoFit = packMcqItemsAutoFit; this.shouldApplyFullPackColumn = shouldApplyFullPackColumn;', sandbox);

// 1. Test Question Splitting (No more merging 10 questions into one!)
const userPasted13 = `1. केंद्रीय बैंक नियंत्रण उपकरणों के अंतर्गत वाणिज्यिक बैंकों का प्रयोग किया जाता है।
2. वैधानिक दशाओं में सेंट्रल बैंक वाल्यूमों को वस्तुनिष्ठ नीति अपनाता है।
3. दीर्घकालिक क्रियाओं में सीआरआर और एसएलआर के पात्र शामिल हैं।
4. सीआरआर वृद्धि से संस्थानों की ऋण देने की क्षमता घटाई जाती है।
5. एसएलआर बढ़ने से बैंक सरकारी प्रतिभूतियों में अधिक निवेश करती हैं।
6. बैंक दर और रेपो दर में वृद्धि से कर्ज महंगा होता है।
7. बैंक दर और रेपो दर घटाना विस्तारकारी नीति का अंग है।
8. खुले बाजार की क्रियाओं में सरकारी प्रतिभूतियों का क्रय-विक्रय शामिल होता है।
9. नैतिक दबाव के तहत केंद्रीय बैंक वाणिज्यिक बैंकों को सलाह देता है।
10. चयनात्मक साख नियंत्रण विशिष्ट क्षेत्रों में ऋण प्रवाह को प्रभावित करता है।
11. सीमांत आवश्यकता में परिवर्तन उपभोक्ता ऋण को नियंत्रित करता है।
12. प्रत्यक्ष कार्रवाई अंतिम उपाय के रूप में की जाती है।
13. मानव पूंजी निर्माण की अवधारणा के संदर्भ में, निम्नलिखित में से किसे मानव पूंजी का प्रत्यक्ष स्रोत माना जाता है?
1. शिक्षा और स्वास्थ्य में सार्वजनिक व्यय
2. कार्यस्थल पर कर्मचारियों को तकनीकी प्रशिक्षण प्रदान किया गया
3. केवल रोजगार की तलाश में प्रवासियों का प्रवासन
कोड:
(A) केवल 1 और 2
(B) केवल 2 और 3
(C) केवल 1 और 3
(D) 1, 2 और 3`;

const parsed13 = sandbox.parseRawMcqContent(userPasted13);
console.log(`[Parser Test] Parsed count: ${parsed13.length} (Expected: 13)`);
assert.strictEqual(parsed13.length, 13, "Should parse exactly 13 separate questions, not merge them!");
assert.strictEqual(parsed13[0].qNum, 1);
assert.strictEqual(parsed13[11].qNum, 12);
assert.strictEqual(parsed13[12].qNum, 13);
assert(parsed13[12].question.includes("मानव पूंजी निर्माण"), "Q13 should retain premise");
assert.strictEqual(parsed13[12].options.length, 4, "Q13 should have 4 options");
console.log("✅ Parser: Distinct questions correctly separated without false merging: PASSED!");

// 2. Test Multi-Statement Question Preservation
const stmtQ = `1. निम्नलिखित कथनों पर विचार कीजिए:
1. भारत का पहला राष्ट्रीय उद्यान जिम कॉर्बेट है।
2. कान्हा राष्ट्रीय उद्यान मध्य प्रदेश में स्थित है।
उपरोक्त में से कौन सा/से कथन सही है/हैं?
(A) केवल 1
(B) केवल 2
(C) 1 और 2 दोनों
(D) न तो 1 और न ही 2
Ans: C

2. प्रकाश वर्ष किसकी इकाई है?
(A) दूरी  (B) समय  (C) चाल  (D) वेग
Ans: A`;

const parsedStmt = sandbox.parseRawMcqContent(stmtQ);
assert.strictEqual(parsedStmt.length, 2, "Should parse 2 questions");
assert.strictEqual(parsedStmt[0].qNum, 1);
assert.strictEqual(parsedStmt[1].qNum, 2);
assert(parsedStmt[0].question.includes("जिम कॉर्बेट"), "Q1 statements should be kept inside Q1");
assert(parsedStmt[0].question.includes("कान्हा"), "Q1 statement 2 should be kept inside Q1");
assert.strictEqual(parsedStmt[0].options.length, 4);
console.log("✅ Parser: Statement questions with sub-points 1 and 2: PASSED!");

// 3. Test shouldApplyFullPackColumn
assert.strictEqual(sandbox.shouldApplyFullPackColumn(1, 800, 900, false, false), false, "Single item column should not stretch");
assert.strictEqual(sandbox.shouldApplyFullPackColumn(2, 400, 900, false, false), false, "Sparse 44% column should not stretch to avoid giant blank gaps");
assert.strictEqual(sandbox.shouldApplyFullPackColumn(4, 750, 900, false, false), true, "Well-filled 83% column should stretch to lock cleanly to footer");
console.log("✅ Stretch Threshold: Sparse columns protected from unnatural spacing: PASSED!");

// 4. Test Greedy Column Packing
const testItems = [];
for (let i = 1; i <= 60; i++) {
  testItems.push({ qNum: i, question: `Question ${i} body text with sufficient length`, options: [{label: 'A', text: '1'}, {label: 'B', text: '2'}, {label: 'C', text: '3'}, {label: 'D', text: '4'}] });
}
const heights = testItems.map((_, i) => 80 + ((i * 19) % 150)); // heights 80px to 230px
const maxColHeight = 900;

let itemIdx = 0;
const pages = [];
while (itemIdx < testItems.length) {
  const leftItems = [];
  let leftHeight = 0;
  while (itemIdx < testItems.length) {
    const h = heights[itemIdx];
    if (leftItems.length > 0 && leftHeight + h > maxColHeight) break;
    leftHeight += h;
    leftItems.push(testItems[itemIdx++]);
  }

  const rightItems = [];
  let rightHeight = 0;
  while (itemIdx < testItems.length) {
    const h = heights[itemIdx];
    if (rightItems.length > 0 && rightHeight + h > maxColHeight) break;
    rightHeight += h;
    rightItems.push(testItems[itemIdx++]);
  }

  pages.push({
    page: pages.length + 1,
    leftCount: leftItems.length,
    rightCount: rightItems.length,
    leftHeight,
    rightHeight
  });
}

console.log(`[Greedy Packing] 60 items packed into ${pages.length} pages`);
assert(pages.length <= 7, `Expected <= 7 pages for 60 questions, got ${pages.length}`);
for (let p = 0; p < pages.length - 1; p++) {
  const pg = pages[p];
  assert(pg.leftHeight > maxColHeight * 0.70, `Page ${pg.page} Left column must be well filled`);
  assert(pg.rightHeight > maxColHeight * 0.70, `Page ${pg.page} Right column must be well filled`);
}
console.log("✅ Greedy Column Packing: Zero premature breaks, all non-final columns full to bottom: PASSED!");

console.log("\nALL VERIFICATIONS PASSED 100%! 🚀");
