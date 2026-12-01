const fs = require('fs');

// We simulate the environment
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
      offsetHeight: 100 // default fallback
    };
  },
  createDocumentFragment: () => {
    return {
      appendChild: () => {}
    };
  }
};

// Mock window / appState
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

// Extract SAMPLE_MCQ_DATASETS
const matchDatasets = appJs.match(/const SAMPLE_MCQ_DATASETS = (\{[\s\S]*?\n\};)/);
eval('var SAMPLE_MCQ_DATASETS = ' + matchDatasets[1]);

// Extract parseRawMcqContent
const parseMatch = appJs.match(/function parseRawMcqContent\([\s\S]*?\nfunction \w+/);
// or evaluate relevant functions
// Instead of regex slicing which might be tricky, let's load app.js in a VM context or sandbox
const vm = require('vm');
const sandbox = {
  document: global.document,
  window: {},
  appState: global.appState,
  console: console,
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  localStorage: {
    getItem: () => null,
    setItem: () => {}
  },
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
};
sandbox.window = sandbox;
vm.createContext(sandbox);

try {
  // Run app.js up to where parseRawMcqContent and packMcqItemsAutoFit are defined
  vm.runInContext(appJs + '; this.parseRawMcqContent = parseRawMcqContent; this.packMcqItemsAutoFit = packMcqItemsAutoFit; this.SAMPLE_MCQ_DATASETS = SAMPLE_MCQ_DATASETS;', sandbox);
  
  const biharItems = sandbox.parseRawMcqContent(sandbox.SAMPLE_MCQ_DATASETS.biharPolice);
  console.log('Total Parsed Questions in biharPolice:', biharItems.length);

  // Let's create realistic heights for these 100 questions
  // Most MCQs: 4 lines of options + 2 lines of question = ~110px.
  // Matching questions: ~250px - 350px.
  // Statement questions: ~180px - 280px.
  const simulatedHeights = biharItems.map((item, idx) => {
    const qLen = (item.question || '').length;
    const optLen = (item.options || []).reduce((a, b) => a + (b.text || '').length, 0);
    // Rough estimate: ~60px base + text height
    return Math.max(70, Math.min(450, Math.round(55 + (qLen * 0.7) + (optLen * 0.5))));
  });

  console.log('Sample simulated heights (first 10):', simulatedHeights.slice(0, 10));

  // Now let's test the current packMcqItemsAutoFit algorithm vs greedy packing!
  const maxColHeight = 900;
  
  // Current algorithm:
  const currentPages = [];
  let i = 0;
  while (i < biharItems.length) {
    let bestJ = i + 1;
    let bestM = i + 1;
    let bestDiff = Infinity;
    let bestLeftH = simulatedHeights[i] || 45;
    let bestRightH = 0;

    for (let j = i + 1; j <= biharItems.length; j++) {
      let foundValidSplit = false;
      let optM = -1;
      let optDiff = Infinity;
      let optLH = 0;
      let optRH = 0;

      let lH = 0;
      for (let m = i + 1; m <= j; m++) {
        if (m === i + 1) {
          lH = simulatedHeights[i] || 45;
        } else {
          lH += simulatedHeights[m - 1] || 45;
        }
        if (lH > maxColHeight) break;

        let rH = 0;
        for (let k = m; k < j; k++) {
          rH += simulatedHeights[k] || 45;
        }

        if (rH <= maxColHeight) {
          foundValidSplit = true;
          const diff = Math.abs(lH - rH);
          if (diff < optDiff) {
            optDiff = diff;
            optM = m;
            optLH = lH;
            optRH = rH;
          }
        }
      }

      if (foundValidSplit) {
        bestJ = j;
        bestM = optM;
        bestDiff = optDiff;
        bestLeftH = optLH;
        bestRightH = optRH;
      } else {
        break;
      }
    }

    currentPages.push({
      page: currentPages.length + 1,
      itemCount: bestJ - i,
      leftCount: bestM - i,
      rightCount: bestJ - bestM,
      leftH: bestLeftH,
      rightH: bestRightH
    });

    i = bestJ;
  }

  const userPastedText = `1. केंद्रीय बैंक नियंत्रण उपकरणों के अंतर्गत वाणिज्यिक बैंकों का प्रयोग किया जाता है।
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

  const userItems = sandbox.parseRawMcqContent(userPastedText);
  console.log('--- USER PASTED TEXT PARSE RESULT ---');
  console.log('Total items parsed:', userItems.length);
  userItems.forEach(it => {
    console.log(`Item Q${it.qNum}:`, it.question.substring(0, 50), '... | options:', it.options.length);
  });

} catch (e) {
  console.error('VM error:', e);
}
