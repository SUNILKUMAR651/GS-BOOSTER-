async function testTranslation() {
  const hindiText = "10 सेमी व्यास का एक सिक्का, f फोकस दूरी वाले एक अवतल दर्पण के ध्रुव से 3.5f की दूरी पर रखा गया है।";
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=hi&tl=en&dt=t&q=${encodeURIComponent(hindiText)}`;
  
  try {
    const res = await fetch(url);
    const data = await res.json();
    console.log("Status:", res.status);
    let translated = "";
    if (Array.isArray(data) && Array.isArray(data[0])) {
      translated = data[0].map(item => item[0]).join("");
    }
    console.log("Hindi to English:", translated);

    // Test English to Hindi
    const enText = "What is the capital of India?";
    const urlHi = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=hi&dt=t&q=${encodeURIComponent(enText)}`;
    const resHi = await fetch(urlHi);
    const dataHi = await resHi.json();
    let translatedHi = "";
    if (Array.isArray(dataHi) && Array.isArray(dataHi[0])) {
      translatedHi = dataHi[0].map(item => item[0]).join("");
    }
    console.log("English to Hindi:", translatedHi);
  } catch (err) {
    console.error("Error:", err);
  }
}

testTranslation();
