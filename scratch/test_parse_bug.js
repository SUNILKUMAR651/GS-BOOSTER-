const fs = require('fs');
const appJs = fs.readFileSync('app.js', 'utf8');

const text = `1. Question one
2. Question two
3. Question three
4. Question four
5. Question five
6. Question six
7. Question seven
8. Question eight
9. Question nine
10. Question ten`;

const vm = require('vm');
const sandbox = {
  document: { addEventListener: () => {}, documentElement: { style: { setProperty: () => {} } }, getElementById: () => null, createElement: () => ({ style: {} }) },
  window: {},
  appState: { mcq: {} }
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(appJs + '; this.parseRawMcqContent = parseRawMcqContent;', sandbox);

const items = sandbox.parseRawMcqContent(text);
console.log('Input questions: 10');
console.log('Parsed items count:', items.length);
items.forEach(it => console.log('Parsed Q' + it.qNum + ':', it.question.replace(/\n/g, ' ')));
