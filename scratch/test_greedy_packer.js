const heights = [];
for (let i = 1; i <= 50; i++) {
  heights.push(50 + (i * 11) % 70); // heights 50px to 120px
}

const pageCapacity = 850; // standard column height in px (~225mm)
const p1Capacity = 600; // page 1 has header and answer key box (~160mm)

let itemIdx = 0;
const pages = [];

while (itemIdx < heights.length) {
  const isP1 = (pages.length === 0);
  const cap = isP1 ? p1Capacity : pageCapacity;

  const col1 = [];
  let h1 = 0;
  while (itemIdx < heights.length && (h1 + heights[itemIdx] <= cap || col1.length === 0)) {
    h1 += heights[itemIdx];
    col1.push(itemIdx++);
  }

  const col2 = [];
  let h2 = 0;
  while (itemIdx < heights.length && (h2 + heights[itemIdx] <= cap || col2.length === 0)) {
    // only start col 2 if we have items
    if (h2 + heights[itemIdx] > cap && col2.length > 0) break;
    h2 += heights[itemIdx];
    col2.push(itemIdx++);
  }

  const col3 = [];
  let h3 = 0;
  while (itemIdx < heights.length && (h3 + heights[itemIdx] <= cap || col3.length === 0)) {
    if (h3 + heights[itemIdx] > cap && col3.length > 0) break;
    h3 += heights[itemIdx];
    col3.push(itemIdx++);
  }

  pages.push({
    isP1,
    col1Count: col1.length,
    col2Count: col2.length,
    col3Count: col3.length,
    totalOnPage: col1.length + col2.length + col3.length,
    h1, h2, h3, cap
  });
}

console.log(`Total Pages: ${pages.length}`);
pages.forEach((p, idx) => {
  console.log(`Page ${idx+1}: items=${p.totalOnPage} (Col1: ${p.col1Count} [${p.h1}px], Col2: ${p.col2Count} [${p.h2}px], Col3: ${p.col3Count} [${p.h3}px] / Cap: ${p.cap}px)`);
});
