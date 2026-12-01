const fs = require('fs');
const appJs = fs.readFileSync('app.js', 'utf8');

const text1 = `1. Question one
2. Question two
3. Question three
4. Question four
5. Question five
6. Question six
7. Question seven
8. Question eight
9. Question nine
10. Question ten`;

const text2 = `1. निम्नलिखित कथनों पर विचार कीजिए:
1. शिक्षा और स्वास्थ्य में सार्वजनिक व्यय
2. कार्यस्थल पर कर्मचारियों को तकनीकी प्रशिक्षण
उपरोक्त में से कौन सा सही है?
(A) केवल 1
(B) केवल 2
Ans: A

2. बेकिंग सोडा का रासायनिक सूत्र है:
(A) Na2CO3  (B) NaHCO3
Ans: B`;

// Let's test the condition:
function shouldBeStatement(parsedNum, blockText) {
  const isStatementContext = /(?:निम्नलिखित|कथनों|विचार|कथन|Statements?|Consider|Match|सुमेलित|सूची|Column|List|स्तंभ)/i.test(blockText);
  const prevItemPattern = new RegExp("(?:^|\\n)\\s*" + (parsedNum - 1) + "(?:[\\.\\)\\:\\-]|\\s+)", "m");
  return isStatementContext && parsedNum >= 2 && parsedNum <= 8 && prevItemPattern.test(blockText);
}

console.log('text1 Q2 should be statement?', shouldBeStatement(2, "1. Question one")); // false -> new question!
console.log('text2 statement 2 should be statement?', shouldBeStatement(2, "1. निम्नलिखित कथनों पर विचार कीजिए:\n1. शिक्षा और स्वास्थ्य")); // true -> statement!
