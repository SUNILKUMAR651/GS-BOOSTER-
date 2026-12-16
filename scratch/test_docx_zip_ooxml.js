const fs = require("fs");
const zlib = require("zlib");
const assert = require("assert");
const vm = require("vm");

const appJs = fs.readFileSync("app.js", "utf8");

// Minimal XML DOMParser shim supporting namespaces/localName/attributes for Node tests
function makeXmlDoc(xmlStr) {
  const clean = xmlStr.replace(/<\?[\s\S]*?\?>/g, "").trim();
  const rootWrapper = { nodeType: 1, tagName: "ROOT", localName: "ROOT", attributes: [], childNodes: [] };
  const stack = [rootWrapper];
  const re = /<\/?([a-zA-Z0-9_:\-]+)([^>]*)>|([^<]+)/g;
  let m;

  function parseAttrs(s) {
    const arr = [];
    const ar = /([a-zA-Z0-9_:\-]+)\s*=\s*["']([^"']*)["']/g;
    let am;
    while ((am = ar.exec(s)) !== null) {
      const name = am[1];
      const colon = name.indexOf(":");
      arr.push({ name, localName: colon !== -1 ? name.slice(colon + 1) : name, value: am[2] });
    }
    return arr;
  }

  while ((m = re.exec(clean)) !== null) {
    const parent = stack[stack.length - 1];
    if (m[3] !== undefined) {
      parent.childNodes.push({ nodeType: 3, nodeValue: m[3], textContent: m[3] });
      continue;
    }
    const raw = m[0];
    const fullName = m[1];
    const attrsStr = m[2] || "";
    const isClose = raw.startsWith("</");
    const isSelf = /\/>\s*$/.test(raw);
    const colon = fullName.indexOf(":");
    const localName = colon !== -1 ? fullName.slice(colon + 1) : fullName;

    if (isClose) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === fullName) {
          stack.length = i;
          break;
        }
      }
    } else {
      const el = {
        nodeType: 1,
        tagName: fullName,
        localName,
        attributes: parseAttrs(attrsStr),
        childNodes: [],
        get textContent() {
          return this.childNodes.map(c => c.textContent || c.nodeValue || "").join("");
        }
      };
      parent.childNodes.push(el);
      if (!isSelf) stack.push(el);
    }
  }
  return { documentElement: rootWrapper.childNodes.find(n => n.nodeType === 1) };
}

// Build a real compressed PKZIP (.docx) ArrayBuffer with Central Directory + Local Headers + DeflateRaw!
function buildRealZipBuffer(filesMap) {
  const encoder = new TextEncoder();
  const localChunks = [];
  const cdChunks = [];
  let offset = 0;

  for (const [name, content] of Object.entries(filesMap)) {
    const nameBytes = encoder.encode(name);
    const rawBytes = typeof content === "string" ? encoder.encode(content) : new Uint8Array(content);
    const deflated = new Uint8Array(zlib.deflateRawSync(rawBytes));

    // Local File Header (30 bytes + filename)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034B50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x08, true); // Simulate Word setting data-descriptor flag where CD holds true sizes!
    lv.setUint16(8, 8, true); // deflate
    lv.setUint32(18, 0, true); // 0 in local header on purpose!
    lv.setUint32(22, 0, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localChunks.push(lh, deflated);

    // Central Directory Header (46 bytes + filename)
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014B50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x08, true);
    cv.setUint16(10, 8, true); // deflate
    cv.setUint32(20, deflated.length, true);
    cv.setUint32(24, rawBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    cdChunks.push(cd);
    offset += lh.length + deflated.length;
  }

  const cdStart = offset;
  let cdSize = 0;
  cdChunks.forEach(c => { cdSize += c.length; });

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054B50, true);
  ev.setUint16(8, cdChunks.length, true);
  ev.setUint16(10, cdChunks.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);

  const totalLen = offset + cdSize + 22;
  const out = new Uint8Array(totalLen);
  let ptr = 0;
  for (const c of localChunks) { out.set(c, ptr); ptr += c.length; }
  for (const c of cdChunks) { out.set(c, ptr); ptr += c.length; }
  out.set(eocd, ptr);
  return out.buffer;
}

const sb = {
  DOMParser: function() {
    this.parseFromString = (str) => makeXmlDoc(str);
  },
  document: {
    addEventListener: () => {},
    documentElement: { style: { setProperty: () => {} } },
    getElementById: () => null,
    createElement: (t) => ({
      tagName: (t || "DIV").toUpperCase(),
      className: "",
      dataset: {},
      style: {},
      children: [],
      _html: "",
      set innerHTML(v) { this._html = String(v || ""); },
      get innerHTML() { return this._html; },
      appendChild: () => {}
    })
  },
  window: {},
  console,
  setTimeout,
  clearTimeout,
  TextDecoder,
  Blob,
  Response,
  DecompressionStream,
  btoa: (str) => Buffer.from(str, "binary").toString("base64"),
  localStorage: { getItem: () => null, setItem: () => {} },
  fetch: () => {}
};
sb.window = sb;
vm.createContext(sb);
vm.runInContext(
  appJs + `; this._api = { appState, extractMcqFromDocxArrayBuffer, parseRawMcqContent, formatMcqQuestionBody, createMcqDomElement, flattenSolutionItemsToSubItems, renderMergedSolutionColumnHtml };`,
  sb
);

const api = sb._api;

// Real minimal PNG header + IEND wrapped bytes for test images
const fakePng1 = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82]);
const fakePng2 = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 5, 6, 7, 8, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82]);
const fakePng3 = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82]);
// EMF wrapper containing an embedded PNG inside!
const fakeEmfWithPng = new Uint8Array([0x01, 0x00, 0x00, 0x00, 99, 88, ...fakePng3, 77, 66]);

const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:v="urn:schemas-microsoft-com:vml"
            xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:body>
    <!-- Q1 mirrors exact Word screenshot media_1797397115371_79bf174e.png: floating wp:anchor BEFORE question text run! -->
    <w:p>
      <w:r>
        <w:drawing>
          <wp:anchor>
            <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
          </wp:anchor>
        </w:drawing>
      </w:r>
      <w:r><w:t>1. कागज को मोड़ने का क्रम और मुड़े हुए कागज को काटने की विधि sp</w:t></w:r>
      <w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>3</w:t></w:r>
      <w:r><w:t> दिखती है।</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>A. विकल्प A</w:t></w:r></w:p>
    <w:p><w:r><w:t>B. विकल्प बी</w:t></w:r></w:p>
    <w:p><w:r><w:t>C. विकल्प C</w:t></w:r></w:p>
    <w:p><w:r><w:t>D. विकल्प डी</w:t></w:r></w:p>
    <w:p><w:r><w:t>Answer: B</w:t></w:r></w:p>
    <w:p><w:r><w:t>Solution:</w:t></w:r></w:p>
    <w:p><w:r><w:t>1 पहला बिंदु देखें:</w:t></w:r></w:p>
    <!-- VML legacy w:pict inside Q1 Solution! -->
    <w:p>
      <w:r><w:pict><v:shape><v:imagedata r:id="rId2"/></v:shape></w:pict></w:r>
    </w:p>
    <w:p><w:r><w:t>2 इसलिए विकल्प B सही है।</w:t></w:r></w:p>

    <!-- Q2 uses Word numPr numbering + mc:AlternateContent Choice & Fallback + EMF-wrapped PNG! -->
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
      <w:r><w:t>यदि दर्पण MN पर रखा गया है:</w:t></w:r>
    </w:p>
    <w:p>
      <w:r>
        <mc:AlternateContent>
          <mc:Choice Requires="wps">
            <w:drawing><wp:anchor><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId3"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing>
          </mc:Choice>
          <mc:Fallback>
            <w:pict><v:shape><v:imagedata r:id="rId2"/></v:shape></w:pict>
          </mc:Fallback>
        </mc:AlternateContent>
      </w:r>
    </w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>पहला</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>दूसरा</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>तीसरा</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>चौथा</w:t></w:r></w:p>
    <w:p><w:r><w:t>Answer: C</w:t></w:r></w:p>
  </w:body>
</w:document>`;

const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.png"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image4.emf"/>
</Relationships>`;

const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="10"><w:lvl w:ilvl="0"><w:start w:val="2"/><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="20"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="upperLetter"/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="20"/></w:num>
</w:numbering>`;

(async () => {
  const docxBuf = buildRealZipBuffer({
    "word/document.xml": docXml,
    "word/_rels/document.xml.rels": relsXml,
    "word/numbering.xml": numberingXml,
    "word/media/image1.png": fakePng1,
    "word/media/image2.png": fakePng2,
    "word/media/image4.emf": fakeEmfWithPng
  });

  const res = await api.extractMcqFromDocxArrayBuffer(docxBuf);
  assert(res && res.text, "OOXML DOCX extraction must succeed on real deflated ZIP");
  assert.strictEqual(res.imageCount, 3, `Expected 3 unique images (anchor PNG + VML PNG + EMF-wrapped PNG without Fallback duplicate), got ${res.imageCount}`);
  assert.strictEqual(res.unsupportedMetafileCount, 0);

  // Leading wp:anchor on Q1 MUST appear AFTER "1. कागज..." (NOT before "1.")
  const q1LinePos = res.text.indexOf("1. कागज को मोड़ने");
  const doc1Pos = res.text.indexOf("[[MCQ_IMG:doc_1]]");
  const optAPos = res.text.indexOf("A. विकल्प A");
  assert(q1LinePos !== -1 && doc1Pos > q1LinePos && doc1Pos < optAPos, "Floating wp:anchor image must be placed AFTER Q1 question text and BEFORE Option A!");
  assert(res.text.includes("sp<sup>3</sup>"), "Superscript must be preserved");
  assert(res.text.includes("[[MCQ_IMG:doc_2]]"), "Legacy VML w:pict image inside solution must be extracted");
  assert(res.text.includes("[[MCQ_IMG:doc_3]]"), "EMF-embedded PNG inside mc:Choice must be extracted cleanly");
  assert(res.text.includes("2. यदि दर्पण MN"), "Word numbering decimal list Q2 must be prefixed cleanly");
  assert(res.text.includes("A. पहला") && res.text.includes("D. चौथा"), "Word numbering upperLetter options A-D must be prefixed cleanly");

  // Feed extracted text into parser + renderers
  api.appState.mcq.inlineImages = res.inlineImages;
  api.appState.mcq.showSolutions = "below";
  const parsed = api.parseRawMcqContent(res.text);
  assert.strictEqual(parsed.length, 2, "Must parse Q1 and Q2 cleanly");
  assert(parsed[0].question.includes("[[MCQ_IMG:doc_1]]"), "Q1 holds floating anchor pic");
  assert(parsed[0].solution.includes("[[MCQ_IMG:doc_2]]"), "Q1 solution holds VML pic");
  assert(parsed[1].question.includes("[[MCQ_IMG:doc_3]]"), "Q2 holds EMF-recovered PNG pic");

  const q1El = api.createMcqDomElement(parsed[0]);
  assert(q1El.innerHTML.includes("data:image/png;base64," + Buffer.from(fakePng1).toString("base64")), "Q1 DOM embeds PNG 1");
  assert(q1El.innerHTML.includes("data:image/png;base64," + Buffer.from(fakePng2).toString("base64")), "Q1 solution DOM embeds VML PNG 2");

  const subs = api.flattenSolutionItemsToSubItems(parsed, 28);
  const solColHtml = api.renderMergedSolutionColumnHtml(subs);
  assert(solColHtml.includes(Buffer.from(fakePng2).toString("base64")), "3-col Solution Booklet embeds VML pic from Solution");

  console.log("✅ Real compressed PKZIP DOCX + wp:anchor + w:pict VML + mc:AlternateContent + EMF raster + numbering verified 100%!");
})();
