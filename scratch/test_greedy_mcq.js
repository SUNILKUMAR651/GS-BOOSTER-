const fs = require('fs');

const appJs = fs.readFileSync('app.js', 'utf8');

// Mock DOM
global.document = {
  addEventListener: () => {},
  documentElement: {
    style: {
      setProperty: () => {}
    }
  },
  getElementById: (id) => null,
  createElement: (tag) => {
    return {
      tagName: tag.toUpperCase(),
      className: '',
      style: {},
      innerHTML: '',
      dataset: {},
      appendChild: () => {},
      removeChild: () => {},
      children: [],
      offsetHeight: 100
    };
  },
  createDocumentFragment: () => ({ appendChild: () => {} })
};

global.appState = {
  mcq: {
    fontFamily: "'Noto Sans Devanagari', 'Inter', sans-serif",
    fontSize: 11.5,
    lineHeight: 1.35,
    itemSpacing: 'standard',
    colDivider: 'solid',
    paginationMode: 'auto',
    optionsLayout: 'auto'
  },
  inPageBanners: {}
};

const vm = require('vm');
const sandbox = {
  document: global.document,
  window: {},
  appState: global.appState,
  console: console,
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  localStorage: { getItem: () => null, setItem: () => {} },
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
};
sandbox.window = sandbox;
vm.createContext(sandbox);

vm.runInContext(appJs + '; this.parseRawMcqContent = parseRawMcqContent; this.SAMPLE_MCQ_DATASETS = SAMPLE_MCQ_DATASETS;', sandbox);

const biharItems = sandbox.parseRawMcqContent(sandbox.SAMPLE_MCQ_DATASETS.biharPolice);
console.log('Total Parsed Questions in biharPolice:', biharItems.length);

// Simulated question heights between 150px and 450px (mimicking real exam paper with statements & matching)
const simulatedHeights = biharItems.map((item, idx) => {
  const qLen = (item.question || '').length;
  const optLen = (item.options || []).reduce((a, b) => a + (b.text || '').length, 0);
  return Math.max(120, Math.min(480, Math.round(80 + (qLen * 0.9) + (optLen * 0.6))));
});

const maxColHeight = 900;

// NEW GREEDY SEQUENTIAL PACKING (Left column fills to bottom first, then Right column fills to bottom):
const greedyPages = [];
let idx = 0;

while (idx < biharItems.length) {
  // Left Column fills to bottom
  const leftItems = [];
  let leftHeight = 0;
  while (idx < biharItems.length) {
    const h = simulatedHeights[idx] || 45;
    if (leftItems.length > 0 && leftHeight + h > maxColHeight) break;
    leftHeight += h;
    leftItems.push(biharItems[idx++]);
  }

  // Right Column fills to bottom
  const rightItems = [];
  let rightHeight = 0;
  while (idx < biharItems.length) {
    const h = simulatedHeights[idx] || 45;
    if (rightItems.length > 0 && rightHeight + h > maxColHeight) break;
    rightHeight += h;
    rightItems.push(biharItems[idx++]);
  }

  greedyPages.push({
    page: greedyPages.length + 1,
    itemCount: leftItems.length + rightItems.length,
    leftCount: leftItems.length,
    rightCount: rightItems.length,
    leftHeight,
    rightHeight
  });
}

console.log('\n--- NEW GREEDY SEQUENTIAL PACKING RESULTS ---');
console.log(`Total Pages: ${greedyPages.length}`);
greedyPages.forEach(p => {
  const leftFillPct = Math.round((p.leftHeight / maxColHeight) * 100);
  const rightFillPct = Math.round((p.rightHeight / maxColHeight) * 100);
  console.log(`Page ${p.page}: items=${p.itemCount} (Left: ${p.leftCount} [${p.leftHeight}px, ${leftFillPct}%], Right: ${p.rightCount} [${p.rightHeight}px, ${rightFillPct}%])`);
});
