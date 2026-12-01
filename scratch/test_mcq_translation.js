const sampleMcq = `1. 10 सेमी व्यास का एक सिक्का, f फोकस दूरी वाले एक अवतल दर्पण के ध्रुव से 3.5f की दूरी पर रखा गया है। प्रतिबिंब का रैखिक आवर्धन और व्यास ज्ञात कीजिए।
(A) क्रमशः 3/5 और 2 सेमी
(B) क्रमशः 2/5 और 4 सेमी
(C) क्रमशः 3/5 और 5 सेमी
(D) क्रमशः 2/5 और 2 सेमी
उत्तर: (B)
व्याख्या:
1 अवतल दर्पण के आवर्धन सूत्र m = -v/u और दर्पण समीकरण 1/f = 1/v + 1/u से रैखिक आवर्धन 2/5 और व्यास 4 सेमी प्राप्त होता है।
2 यह वास्तविक और उल्टा प्रतिबिंब बनाता है।`;

async function translateText(text, fromLang, toLang) {
  if (!text || !text.trim()) return text;
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${fromLang}&tl=${toLang}&dt=t&q=${encodeURIComponent(text.trim())}`;
  try {
    const res = await fetch(url);
    const data = await res.json();
    if (Array.isArray(data) && Array.isArray(data[0])) {
      return data[0].map(item => item[0]).join("");
    }
  } catch (e) {
    console.warn("Translation failed, returning text:", e);
  }
  return text;
}

async function translateMcqBatch(rawText, fromLang, toLang) {
  const lines = rawText.split(/\r?\n/);
  const outLines = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      outLines.push(line);
      continue;
    }

    // 1. Answer lines
    const ansMatch = trimmed.match(/^(Ans(?:wer)?|उत्तर)\s*[:\-]\s*(\(?[A-Da-d]\)?)/i);
    if (ansMatch) {
      const prefix = (toLang === "hi") ? "उत्तर:" : "Ans:";
      outLines.push(`${prefix} ${ansMatch[2]}`);
      continue;
    }

    // 2. Solution header
    if (/^(व्याख्या|हल|solution|explanation)\s*[:\-]?$/i.test(trimmed)) {
      const header = (toLang === "hi") ? "व्याख्या:" : "Solution:";
      outLines.push(header);
      continue;
    }

    // 3. Option lines (check if line contains (A), (B), etc.)
    const optRegex = /\(([A-Da-d1-4])\)\s*([^()]+?)(?=\s*\([A-Da-d1-4]\)|$)/g;
    const optMatches = [...trimmed.matchAll(optRegex)];
    if (optMatches.length > 0) {
      let reconstructed = "";
      for (const m of optMatches) {
        const label = m[1].toUpperCase();
        const optText = m[2].trim();
        const transOpt = await translateText(optText, fromLang, toLang);
        reconstructed += `(${label}) ${transOpt}  `;
      }
      outLines.push(reconstructed.trim());
      continue;
    }

    // 4. Question number prefix e.g. "1. " or "Q.1 "
    const qNumMatch = trimmed.match(/^((?:Q\.?\s*)?\d+[\.\)]\s*)(.*)/i);
    if (qNumMatch) {
      const prefix = qNumMatch[1];
      const qBody = qNumMatch[2];
      const transBody = await translateText(qBody, fromLang, toLang);
      outLines.push(`${prefix}${transBody}`);
      continue;
    }

    // 5. Solution numbered point e.g. "1 " or "2 "
    const solPointMatch = trimmed.match(/^(\d+\s+)(.*)/);
    if (solPointMatch) {
      const pfx = solPointMatch[1];
      const body = solPointMatch[2];
      const transBody = await translateText(body, fromLang, toLang);
      outLines.push(`${pfx}${transBody}`);
      continue;
    }

    // Default: translate entire line
    const transLine = await translateText(trimmed, fromLang, toLang);
    outLines.push(transLine);
  }

  return outLines.join("\n");
}

(async () => {
  const enResult = await translateMcqBatch(sampleMcq, "hi", "en");
  console.log("=== TRANSLATED TO ENGLISH ===");
  console.log(enResult);

  console.log("\n=== TRANSLATED BACK TO HINDI ===");
  const hiResult = await translateMcqBatch(enResult, "en", "hi");
  console.log(hiResult);
})();
