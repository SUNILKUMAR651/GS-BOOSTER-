const fs = require("fs");
const assert = require("assert");
const vm = require("vm");

const appJs = fs.readFileSync("app.js", "utf8");

function makeDomNode(html) {
  // Lightweight HTML element/DOMParser shim using simple recursive parser for test cases
  function parseChildren(inner) {
    const children = [];
    const tokens = [];
    const tagRe = /<\/?([a-zA-Z0-9]+)([^>]*)>/g;
    let last = 0;
    let m;
    while ((m = tagRe.exec(inner)) !== null) {
      if (m.index > last) tokens.push({ type: "text", val: inner.slice(last, m.index) });
      const raw = m[0];
      const tag = m[1].toUpperCase();
      const attrsStr = m[2] || "";
      const isClose = raw.startsWith("</");
      const isSelf = /\/>\s*$/.test(raw) || tag === "IMG" || tag === "BR";
      tokens.push({ type: isClose ? "close" : (isSelf ? "self" : "open"), tag, attrsStr });
      last = tagRe.lastIndex;
    }
    if (last < inner.length) tokens.push({ type: "text", val: inner.slice(last) });

    function parseAttrs(s) {
      const attrs = {};
      const re = /([a-zA-Z0-9\-]+)\s*=\s*["']([^"']*)["']/g;
      let am;
      while ((am = re.exec(s)) !== null) attrs[am[1].toLowerCase()] = am[2];
      return attrs;
    }

    const root = { nodeType: 1, tagName: "BODY", childNodes: [], children: [] };
    const stack = [root];

    for (const tk of tokens) {
      const parent = stack[stack.length - 1];
      if (tk.type === "text") {
        const tn = { nodeType: 3, nodeValue: tk.val };
        parent.childNodes.push(tn);
      } else if (tk.type === "open" || tk.type === "self") {
        const attrs = parseAttrs(tk.attrsStr);
        const el = {
          nodeType: 1,
          tagName: tk.tag,
          attrs,
          childNodes: [],
          children: [],
          getAttribute: (k) => attrs[k.toLowerCase()] || null,
          querySelector: (sel) => {
            const want = sel.toUpperCase();
            return el.children.find(c => c.tagName === want) || null;
          },
          querySelectorAll: (sel) => {
            const list = [];
            const targets = sel.split(",").map(s => s.replace(/^.*>\s*/, "").trim().toUpperCase());
            const walk = (n) => {
              (n.children || []).forEach(c => {
                if (targets.includes(c.tagName)) list.push(c);
                walk(c);
              });
            };
            walk(el);
            return list;
          },
          get textContent() {
            return (this.childNodes || []).map(ch => ch.nodeType === 3 ? ch.nodeValue : ch.textContent).join("");
          }
        };
        parent.childNodes.push(el);
        parent.children.push(el);
        if (tk.type === "open") stack.push(el);
      } else if (tk.type === "close") {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].tagName === tk.tag) {
            stack.length = i;
            break;
          }
        }
      }
    }
    return root;
  }
  return parseChildren(html);
}

function makeFakeElement(tag) {
  let _html = "";
  const el = {
    tagName: (tag || "DIV").toUpperCase(),
    className: "",
    dataset: {},
    style: {},
    children: [],
    set innerHTML(v) {
      _html = String(v || "");
      const m = _html.match(/^\s*<div[^>]*>/);
      el.firstElementChild = m ? { tagName: "DIV", outerHTML: _html, offsetHeight: 40 } : null;
    },
    get innerHTML() { return _html; },
    get outerHTML() {
      return `<${el.tagName.toLowerCase()} class="${el.className}">${_html}</${el.tagName.toLowerCase()}>`;
    },
    appendChild: (ch) => { el.children.push(ch); return ch; }
  };
  return el;
}

const sb = {
  DOMParser: function() {
    this.parseFromString = (html) => ({ body: makeDomNode(html) });
  },
  document: {
    addEventListener: () => {},
    documentElement: { style: { setProperty: () => {} } },
    getElementById: () => null,
    createElement: (t) => makeFakeElement(t)
  },
  window: {},
  console,
  setTimeout,
  clearTimeout,
  localStorage: { getItem: () => null, setItem: () => {} },
  fetch: async () => ({ ok: true, json: async () => [[["translated"]]] })
};
sb.window = sb;
vm.createContext(sb);
vm.runInContext(
  appJs + `
  ; this._api = {
    appState,
    extractMcqFromDocxHtml,
    parseRawMcqContent,
    formatMcqQuestionBody,
    createMcqDomElement,
    formatMcqSolutionHtml,
    flattenSolutionItemsToSubItems,
    renderSingleSubItemHtml,
    renderMergedSolutionColumnHtml,
    highlightFormattedText,
    runFullCorrections,
    translateMcqLine
  };`,
  sb
);

const api = sb._api;

const sampleDocxHtml = `
  <p>1. कागज को मोड़ने का क्रम और मुड़े हुए कागज को काटने की विधि निम्नलिखित आकृतियों में दिखाई गई है। खुलने पर यह पेपर कैसा दिखेगा?</p>
  <p><img src="data:image/png;base64,AAA_Q1_FOLD" /></p>
  <p>A. विकल्प A</p>
  <p>B. विकल्प बी</p>
  <p>C. विकल्प C</p>
  <p>D. विकल्प डी</p>
  <p>Answer: B</p>
  <p>Solution:</p>
  <p>1 कोई भी कट लगाने से पहले कागज को मोड़ा जाता है।</p>
  <p><img src="data:image/png;base64,BBB_SOL1_DIAG" /></p>
  <p>2 इसलिए विकल्प B सही है।</p>

  <p>15. उस वेन आरेख का चयन करें जो निम्नलिखित श्रेणियों के बीच संबंधों को सबसे अच्छा दर्शाता है।</p>
  <p><img src="data:image/png;base64,CCC_Q15_VENN" /></p>
  <p>आदमी, डॉक्टर, शिक्षक</p>
  <p>A. <img src="data:image/png;base64,DDD_OPT_A" /></p>
  <p>B. विकल्प बी</p>
  <p>C. विकल्प C</p>
  <p>D. विकल्प डी</p>
  <p>Answer: C</p>
  <p>Solution:</p>
  <p><img src="data:image/png;base64,EEE_SOL15_FIRST" /></p>
  <p>1 मनुष्य एक व्यापक श्रेणी है।</p>
`;

const extracted = api.extractMcqFromDocxHtml(sampleDocxHtml, {});
assert.strictEqual(extracted.imageCount, 5, "Should extract all 5 embedded images");
assert(extracted.text.includes("[[MCQ_IMG:doc_1]]"), "Q1 image token missing");
assert(extracted.text.includes("[[MCQ_IMG:doc_2]]"), "Sol 1 image token missing");
assert(extracted.text.includes("A. [[MCQ_IMG:doc_4]]"), "Option A image should stay on Option A line");
assert(
  extracted.text.indexOf("[[MCQ_IMG:doc_3]]") < extracted.text.indexOf("आदमी, डॉक्टर, शिक्षक"),
  "Q15 image must stay right before 'आदमी, डॉक्टर, शिक्षक'"
);
console.log("✅ 1. DOCX HTML extraction order & image token placement passed!");

// Hydrate appState as upload handler does
api.appState.mcq.inlineImages = extracted.inlineImages;
api.appState.mcq.rawMcqContent = extracted.text;
api.appState.mcq.showSolutions = "below";

const items = api.parseRawMcqContent(extracted.text);
assert.strictEqual(items.length, 2, "Should parse Q1 and Q15 cleanly");
assert.strictEqual(items[0].qNum, 1);
assert.strictEqual(items[1].qNum, 15);
assert(items[0].question.includes("[[MCQ_IMG:doc_1]]"), "Q1 diagram must belong to question");
assert(!items[0].question.includes("doc_2"), "Sol 1 diagram must NOT leak into Q1 question");
assert(items[0].solution.includes("[[MCQ_IMG:doc_2]]"), "Sol 1 diagram must belong to Q1 solution");
assert(items[1].question.includes("[[MCQ_IMG:doc_3]]"), "Q15 Venn image must belong to Q15 question");
assert.strictEqual(items[1].options[0].text, "[[MCQ_IMG:doc_4]]", "Q15 Option A must keep its image");
assert(items[1].solution.includes("[[MCQ_IMG:doc_5]]"), "Sol 15 image must belong to Q15 solution");
console.log("✅ 2. MCQ parsing cleanly separates question, option, and solution images!");

// Question DOM verification
const q1Dom = api.createMcqDomElement(items[0]);
const q1Html = q1Dom.innerHTML;
assert(q1Html.includes('data:image/png;base64,AAA_Q1_FOLD'), "Q1 DOM must embed Q1 img data URI");
assert(q1Html.includes('data:image/png;base64,BBB_SOL1_DIAG'), "Q1 inline solution must embed Sol 1 img data URI");
assert(
  q1Html.indexOf('AAA_Q1_FOLD') < q1Html.indexOf('विकल्प A'),
  "Q1 image must render AFTER Q1 text and BEFORE Option A"
);

const q15Dom = api.createMcqDomElement(items[1]);
const q15Html = q15Dom.innerHTML;
assert(q15Html.includes('data:image/png;base64,CCC_Q15_VENN'), "Q15 Venn diagram missing");
assert(
  q15Html.indexOf('CCC_Q15_VENN') < q15Html.indexOf('आदमी, डॉक्टर, शिक्षक'),
  "Q15 Venn diagram must appear before 'आदमी, डॉक्टर, शिक्षक' just like the doc"
);
assert(q15Html.includes('class="mcq-opt-inline-img"'), "Q15 Option A should render option image");
console.log("✅ 3. Exact visual placement in Questions, Options, and Inline Solutions verified!");

// 3-Column Solution Booklet flattening & merged rendering verification
const subItems = api.flattenSolutionItemsToSubItems(items, 28);
const sol1ImgSub = subItems.find(s => s.type === "image" && s.qNum === 1);
const sol15ImgSub = subItems.find(s => s.type === "image" && s.qNum === 15);
assert(sol1ImgSub && sol1ImgSub.imgId === "doc_2", "Sol 1 must emit atomic image subItem doc_2");
assert(sol15ImgSub && sol15ImgSub.imgId === "doc_5" && sol15ImgSub.isFirstPointOfQuestion === true, "Sol 15 image at start must carry Solution: label");

const colHtml = api.renderMergedSolutionColumnHtml(subItems);
assert(colHtml.includes('BBB_SOL1_DIAG'), "Solution booklet column HTML must include Sol 1 picture");
assert(colHtml.includes('EEE_SOL15_FIRST'), "Solution booklet column HTML must include Sol 15 picture");
assert(colHtml.includes('Solution:'), "Solution label must remain visible when solution starts with a pic");
console.log("✅ 4. 3-Column Solution Booklet atomic image rendering verified!");

// Formula / Correction & Translator token integrity verification
const corr = api.runFullCorrections("1. H2O [[MCQ_IMG:doc_2]] CO2\n2. H2O");
assert(corr.text.includes("[[MCQ_IMG:doc_2]]"), "runFullCorrections must preserve image token untouched");
assert(corr.text.includes("H₂O") && corr.text.includes("CO₂"), "Formulas outside token still formatted");

const hl = api.highlightFormattedText("CO2 [[MCQ_IMG:doc_2]] H2O", "question");
assert(hl.includes("AAA_Q1_FOLD") === false && hl.includes("BBB_SOL1_DIAG"), "highlightFormattedText renders exact token");
assert(!hl.includes("doc<sub>2</sub>"), "Must NEVER mangle doc_2 into subscript");

(async () => {
  const pureImgTrans = await api.translateMcqLine("[[MCQ_IMG:doc_1]]", "hi", "en");
  assert.strictEqual(pureImgTrans, "[[MCQ_IMG:doc_1]]", "Pure image line must stay untouched during translation");

  const optImgTrans = await api.translateMcqLine("A. [[MCQ_IMG:doc_4]]", "hi", "en");
  assert.strictEqual(optImgTrans, "A. [[MCQ_IMG:doc_4]]", "Option image line must keep token during translation");

  const mixedTrans = await api.translateMcqLine("1. प्रश्न [[MCQ_IMG:doc_1]] बाद का पाठ", "hi", "en");
  assert(mixedTrans.includes("[[MCQ_IMG:doc_1]]"), "Mixed sentence translation must keep [[MCQ_IMG:doc_1]] verbatim");
  console.log("✅ 5. Formula safety and 1-Click translation image token preservation verified!");
  console.log("\n🎉 ALL DOCX IMAGE EXTRACTION & RENDERING CHECKS PASSED!");
})();
