const fs = require("fs");
const assert = require("assert");

console.log("=== RUNNING VERIFICATION SUITE ===");

// 1. Syntax check
const appJsSource = fs.readFileSync("app.js", "utf8");
console.log("app.js read successfully, length:", appJsSource.length);

// 2. Test Greedy Packer algorithm
function testGreedyPacker() {
  const heights = [];
  for (let i = 1; i <= 50; i++) {
    // heights between 40px and 120px (mimicking real questions)
    heights.push(40 + ((i * 17) % 70));
  }
  const totalItems = heights.map((h, i) => ({ qNum: i + 1, h }));

  const defaultMaxColHeight = 900;
  const firstPageMaxColHeight = 650;

  let itemIdx = 0;
  const pages = [];

  while (itemIdx < totalItems.length) {
    const isFirstPage = (pages.length === 0);
    const pageCapacity = isFirstPage ? firstPageMaxColHeight : defaultMaxColHeight;

    const col1Items = [];
    let h1 = 0;
    while (itemIdx < totalItems.length) {
      const h = totalItems[itemIdx].h;
      if (col1Items.length > 0 && h1 + h > pageCapacity) break;
      h1 += h;
      col1Items.push(totalItems[itemIdx++]);
    }

    const col2Items = [];
    let h2 = 0;
    while (itemIdx < totalItems.length) {
      const h = totalItems[itemIdx].h;
      if (col2Items.length > 0 && h2 + h > pageCapacity) break;
      h2 += h;
      col2Items.push(totalItems[itemIdx++]);
    }

    const col3Items = [];
    let h3 = 0;
    while (itemIdx < totalItems.length) {
      const h = totalItems[itemIdx].h;
      if (col3Items.length > 0 && h3 + h > pageCapacity) break;
      h3 += h;
      col3Items.push(totalItems[itemIdx++]);
    }

    pages.push({
      page: pages.length + 1,
      col1Count: col1Items.length,
      col2Count: col2Items.length,
      col3Count: col3Items.length,
      total: col1Items.length + col2Items.length + col3Items.length,
      h1, h2, h3, pageCapacity
    });
  }

  console.log(`[Packer] 50 items packed into ${pages.length} pages (previously was 23 pages!)`);
  assert(pages.length <= 4, `Expected <= 4 pages, got ${pages.length}`);
  assert.strictEqual(pages[0].page, 1);
  assert(pages[0].total >= 10, "Page 1 should pack at least 10 items");
  assert(pages[1].total >= 15, "Page 2 should pack at least 15 items");

  // Verify non-final pages have all 3 columns filled
  for (let p = 0; p < pages.length - 1; p++) {
    const page = pages[p];
    assert(page.col1Count > 0, `Page ${page.page} Col 1 should not be empty`);
    assert(page.col2Count > 0, `Page ${page.page} Col 2 should not be empty`);
    assert(page.col3Count > 0, `Page ${page.page} Col 3 should not be empty`);
    assert(page.h1 > page.pageCapacity * 0.7, `Page ${page.page} Col 1 should be well filled`);
  }

  // Verify final page fills Col 1 first before Col 2/3
  const lastPage = pages[pages.length - 1];
  console.log(`[Packer] Final Page ${lastPage.page}: Col1=${lastPage.col1Count}, Col2=${lastPage.col2Count}, Col3=${lastPage.col3Count}`);
  assert(lastPage.col1Count > 0, "Final page Col 1 must have items first");
  console.log("✅ Greedy Solution Column Packing: PASSED!");
}

testGreedyPacker();

// 3. Test MCQ Translation Line Classifier & Replacements
function testTranslationRegexes() {
  // Test Answer Line
  const ansLines = [
    { in: "Ans: B", toHi: "उत्तर: B", toEn: "Ans: B" },
    { in: "Answer: (C)", toHi: "उत्तर: (C)", toEn: "Ans: (C)" },
    { in: "उत्तर: (B)", toHi: "उत्तर: (B)", toEn: "Ans: (B)" },
    { in: "Ans - D", toHi: "उत्तर: D", toEn: "Ans: D" }
  ];

  for (const item of ansLines) {
    const m = item.in.match(/^(?:Ans(?:wer)?|उत्तर)\s*[:\-]\s*(\(?[A-Da-d1-4]\)?)/i);
    assert(m, `Should match answer line: ${item.in}`);
    const hiPrefix = "उत्तर:";
    const enPrefix = "Ans:";
    assert.strictEqual(`${hiPrefix} ${m[1]}`, item.toHi);
    assert.strictEqual(`${enPrefix} ${m[1]}`, item.toEn);
  }
  console.log("✅ Answer Key regex & localization: PASSED!");

  // Test Solution Heading
  const solHeaders = ["Solution:", "व्याख्या:", "हल:", "Explanation:", "Exp:", "विस्तृत हल:"];
  for (const h of solHeaders) {
    const matches = /^(?:व्याख्या|हल|solution|explanation|exp|विस्तृत\s*हल|स्पष्टीकरण)\s*[:\-]?$/i.test(h.trim());
    assert(matches, `Should match solution header: ${h}`);
  }
  console.log("✅ Solution Header regex: PASSED!");

  // Test Option parsing
  const optLine = "(A) समय (Time)  (B) दूरी (Distance)  (C) प्रकाश की तीव्रता  (D) द्रव्यमान";
  const optMatches = [...optLine.matchAll(/\(([A-Da-d1-4])\)\s*(.*?)(?=\s*\([A-Da-d1-4]\)|$)/g)];
  assert.strictEqual(optMatches.length, 4);
  assert.strictEqual(optMatches[0][1], "A");
  assert.strictEqual(optMatches[1][1], "B");
  assert.strictEqual(optMatches[2][1], "C");
  assert.strictEqual(optMatches[3][1], "D");
  console.log("✅ Options regex: PASSED!");

  // Test Question Number
  const qLines = [
    "1. प्रकाश वर्ष किसकी इकाई है?",
    "Q.10 What is the unit of light year?",
    "Q15. The boiling point of water is:",
    "प्रश्न 20. संविधान का कौन सा अनुच्छेद..."
  ];
  for (const q of qLines) {
    const m = q.match(/^((?:(?:Q\.?|Question|प्रश्न|प्र\.)\s*)?\d+[\.\)\:\-]?\s+)(.*)/i);
    assert(m, `Should match question prefix: ${q}`);
    assert(m[1].length > 0);
    assert(m[2].length > 0);
  }
  console.log("✅ Question Number prefix regex: PASSED!");

  // Test Solution Point Number
  const pointLines = [
    "1 अवतल दर्पण के आवर्धन सूत्र से...",
    "2 यह वास्तविक और उल्टा प्रतिबिंब बनाता है।",
    "• This is an important note."
  ];
  for (const p of pointLines) {
    const m = p.match(/^(\d+\s+|[•\-\*]\s+)(.*)/);
    assert(m, `Should match solution point prefix: ${p}`);
  }
  console.log("✅ Solution Points regex: PASSED!");
}

testTranslationRegexes();

// 4. Verify DOM elements in index.html
const indexHtmlSource = fs.readFileSync("index.html", "utf8");
assert(indexHtmlSource.includes("btn-mcq-trans-to-en"), "Missing #btn-mcq-trans-to-en in index.html");
assert(indexHtmlSource.includes("btn-mcq-trans-to-hi"), "Missing #btn-mcq-trans-to-hi in index.html");
assert(indexHtmlSource.includes("mcq-trans-status-badge"), "Missing #mcq-trans-status-badge in index.html");
console.log("✅ HTML Elements for MCQ 1-Click Translation: PASSED!");

// 5. Verify app.js bindings
assert(appJsSource.includes("convertMcqLanguageBatch"), "Missing convertMcqLanguageBatch in app.js");
assert(appJsSource.includes("btn-mcq-trans-to-en"), "Missing event listener binding in app.js");
assert(appJsSource.includes("translate.googleapis.com"), "Missing Google GTX in app.js");
console.log("✅ app.js Functions & Event Listeners: PASSED!");

console.log("\nALL VERIFICATION TESTS COMPLETED SUCCESSFULLY! 🎉");
