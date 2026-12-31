// Run via prepare-samples.py with Playwright and its Chromium browser installed.
const { chromium } = require('playwright');
const sharp = require('sharp');
const fs = require('node:fs');
const path = require('node:path');
const sheets = JSON.parse(fs.readFileSync(0,'utf8'));
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({deviceScaleFactor:2});
    for (const [key,sheet] of Object.entries(sheets)) {
      const widths = sheet.widths.map(w => Math.round(w * 7));
      const width = widths.reduce((a,b)=>a+b,42);
      await page.setViewportSize({width,height:900});
      await page.setContent(`<style>
      *{box-sizing:border-box}body{margin:0;font:15px Arial,"Nirmala UI",sans-serif}
      table{width:100%;table-layout:fixed;border-collapse:collapse}
      td,th{border:1px solid #c2c7c4;padding:8px;line-height:1.35;overflow-wrap:anywhere}
      td{height:60px}th,footer{background:#f1f3f2;color:#424744;font:14px "Segoe UI",sans-serif}
      th{padding:5px}tr:nth-child(3) td:nth-child(3){outline:2px solid #107c41;outline-offset:-2px}
      tr:first-child th:nth-child(3),tr:nth-child(3) th{background:#d6eddf;color:#12653b;font-weight:700}
      footer{display:flex;align-items:center;padding-left:42px;gap:6px;border-bottom:1px solid #ddd}
      span{padding:9px 18px;font-size:16px}
      span:nth-child(2){background:white;color:#107c41;border-bottom:3px solid;font-weight:600}
      </style><main><table><colgroup></colgroup></table><footer></footer></main>`);
      await page.evaluate(({widths,rows,tabs})=>{
        const table=document.querySelector('table');
        const letters=table.insertRow();
        for(const [i,width] of [41,...widths].entries()){
          const col=document.createElement('col');
          col.style.width=width+'px';
          table.querySelector('colgroup').append(col);
          letters.append(document.createElement('th'));
          letters.lastChild.textContent=i?String.fromCharCode(64+i):'';
        }
        rows.forEach((cells,index)=>{
          const tr=table.insertRow();
          tr.append(document.createElement('th'));
          tr.firstChild.textContent=index+5;
          for(const cell of cells){
            const td=tr.insertCell();
            td.textContent=cell.text??'';
            Object.assign(td.style,{background:cell.fill,color:cell.ink,fontWeight:cell.bold?'bold':'normal',textAlign:cell.align||'left'});
          }
        });
        for(const name of tabs){
          const tab=document.createElement('span');
          tab.textContent=name;
          document.querySelector('footer').append(tab);
        }
      },{...sheet,widths});
      const png=await page.locator('main').screenshot();
      await sharp(png).webp({quality:93}).toFile(path.resolve(__dirname,'../public/samples',key+'.webp'));
    }
  } finally { await browser.close(); }
})();
