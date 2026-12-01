const fs = require('fs');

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

// Test parser logic with the fix:
function parseRawMcqContentFixed(rawText) {
  if (!rawText || !rawText.trim()) return [];

  const lines = rawText.split(/\r?\n/);
  const qBlocks = [];
  let currentBlock = null;

  const explicitQRegex = /^\s*(?:Q\.?\s*|Question\s*|प्रश्न\s*|प्र\.\s*)(\d+)[\.\)\:\-]?/i;
  const numStartRegex = /^\s*(\d+)[\.\)\:\-]\s+(.*)$/;
  const solHeaderRegex = /^\s*(?:Solution|व्याख्या|हल|Explanation|Exp|विस्तृत\s*हल|स्पष्टीकरण)\s*[:\-\—]?/i;
  const optLineRegex = /^\s*(?:\([A-Da-d1-4]\)|[A-Da-d][\.\)]|[1-4]\))\s+/;

  let inSolution = false;
  let currentQNum = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      if (currentBlock) currentBlock.lines.push(line);
      continue;
    }

    if (solHeaderRegex.test(line)) {
      inSolution = true;
    }

    const explicitMatch = line.match(explicitQRegex);
    const numMatch = line.match(numStartRegex);

    let isNewQ = false;
    let detectedQNum = 0;

    if (explicitMatch) {
      isNewQ = true;
      detectedQNum = parseInt(explicitMatch[1], 10);
      inSolution = false;
    } else if (numMatch && !optLineRegex.test(line)) {
      const parsedNum = parseInt(numMatch[1], 10);
      if (!currentBlock) {
        isNewQ = true;
        detectedQNum = parsedNum;
      } else {
        const blockText = currentBlock.lines.join("\n");
        const isInsideMatchBlock = /(?:Column|List|कॉलम|सूची|स्तंभ|सुमेलित|Match)/i.test(blockText);
        const hasUpperOptions = /(?:\([A-D]\)|(?:\r?\n\s*|\s+)[A-D][\.\)])[\s\S]*(?:\([B-D]\)|(?:\r?\n\s*|\s+)[B-D][\.\)])/.test(blockText);
        const hasLowerOptions = !isInsideMatchBlock && /(?:\([a-d]\)|(?:\r?\n\s*|\s+)[a-d][\.\)])[\s\S]*(?:\([b-d]\)|(?:\r?\n\s*|\s+)[b-d][\.\)])/.test(blockText);
        const hasOptions = hasUpperOptions || hasLowerOptions;
        const hasAns = /(?:\b(?:Ans|Answer|Key)\b\s*[:\-\—\=]?|(?:^|[\s\r\n])उत्तर\s*[:\-\—\=]|(?:^|[\s\r\n])उत्तर\s*\([A-Ea-e1-5]\))/i.test(blockText);

        if (inSolution) {
          isNewQ = true;
          detectedQNum = parsedNum;
          inSolution = false;
        } else if (hasAns || hasOptions) {
          isNewQ = true;
          detectedQNum = parsedNum;
        } else {
          // Check if blockText genuinely has statement / matching context
          const isStatementContext = /(?:निम्नलिखित|कथनों|विचार|कथन|Statements?|Consider|Match|सुमेलित|सूची|Column|List|स्तंभ)/i.test(blockText);
          const isInsideStatementList = isStatementContext && parsedNum >= 1 && parsedNum <= 8;

          if (!isInsideStatementList) {
            isNewQ = true;
            detectedQNum = parsedNum;
          }
        }
      }
    }

    if (isNewQ) {
      if (currentBlock) {
        qBlocks.push(currentBlock);
      }
      currentQNum = detectedQNum || (currentBlock ? currentBlock.qNum + 1 : 1);
      currentBlock = {
        qNum: currentQNum,
        lines: [line]
      };
    } else if (currentBlock) {
      currentBlock.lines.push(line);
    }
  }

  if (currentBlock) {
    qBlocks.push(currentBlock);
  }

  return qBlocks;
}

const parsedBlocks = parseRawMcqContentFixed(userPastedText);
console.log('Total questions parsed:', parsedBlocks.length);
parsedBlocks.forEach(b => {
  console.log(`Q${b.qNum}: ${b.lines[0].substring(0, 50)}... (lines: ${b.lines.length})`);
});
