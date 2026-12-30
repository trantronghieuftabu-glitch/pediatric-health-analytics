// Standalone aggregate chart export with already-installed React/Recharts.
// Bundle/cache/Chrome profile stay in private temp; no app server is started.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const here=path.dirname(fileURLToPath(import.meta.url));
const repo=path.resolve(here,'../../..');
const out=path.resolve(process.argv[2]),temp=path.resolve(process.argv[3]);
assert(out===here||!out.startsWith(repo+path.sep));
const require=createRequire(path.join(repo,'pediatric-health-web/package.json'));
const {build}=require('esbuild');
const config=JSON.parse(await fs.readFile(path.join(here,'config.json'),'utf8'));
const text=await fs.readFile(path.join(out,'metrics.csv'),'utf8');
const lines=text.trim().split(/\r?\n/),columns=lines.shift().split(',');
const rows=lines.map(line=>Object.fromEntries(line.split(',').map((v,i)=>[columns[i],v])));
const models=['historical_mean','poisson_regression','lightgbm_train_only','lightgbm_final'];
const data=config.disease_ids.map(id=>({id,...Object.fromEntries(models.map(model=>[model,Object.fromEntries(['MAE','RMSE','mean_poisson_deviance'].map(metric=>[metric,+rows.find(r=>r.disease_group_id===id&&r.model===model)[metric]]))]))}));
const source=`
import React,{useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {BarChart,Bar,XAxis,YAxis,CartesianGrid} from 'recharts';
const data=${JSON.stringify(data)};
const models=${JSON.stringify(models)};
const colors=['#64748b','#0f766e','#2563eb','#d97706'];
const labels=['Historical Mean / TRAIN','Poisson Regression / TRAIN','LightGBM / TRAIN only','LightGBM final / TRAIN+VAL'];
function App(){useEffect(()=>{window.__CHART_READY__=true;},[]);return <main>
 <h1>Count V2: five-disease baseline comparison</h1>
 <p>Same historical TEST: 2,772 contexts per disease. Lower is better.</p>
 <p>Blue/gray/teal share TRAIN fit. Orange final model has additional VALIDATION fit.</p>
 <div className="legend">{models.map((m,i)=><span key={m}><b style={{background:colors[i]}}/>{labels[i]}</span>)}</div>
 {['MAE','RMSE','mean_poisson_deviance'].map((metric,index)=><section key={metric}>
 <h2>{['MAE (hospital encounters)','RMSE (hospital encounters)','Mean Poisson deviance (prediction floor 1e-12)'][index]}</h2>
 <BarChart width={1200} height={340} data={data.map(r=>({id:r.id,...Object.fromEntries(models.map(m=>[m,r[m][metric]]))}))} margin={{top:12,right:24,left:25,bottom:12}}>
 <CartesianGrid stroke="#e2e8f0" vertical={false}/><XAxis dataKey="id" tick={{fontSize:14,fill:'#334155'}}/><YAxis domain={[0,'auto']} tickFormatter={n=>Number(n).toFixed(1)} tick={{fontSize:13,fill:'#334155'}} width={70}/>
 {models.map((m,i)=><Bar key={m} dataKey={m} fill={colors[i]} isAnimationActive={false} maxBarSize={38}/>)}</BarChart></section>)}
 <p className="foot">IDs:169 pneumonia;170 bronchitis/bronchiolitis;165 pharyngitis/tonsillitis;6 intestinal infections;176 asthma.</p>
 <p className="foot">Five selected demo groups; not representative of 221 models. H14 targets overlap; no significance/clinical claim.</p>
 </main>}
createRoot(document.getElementById('root')).render(<App/>);
`;
await build({stdin:{contents:source,resolveDir:path.join(repo,'pediatric-health-web'),sourcefile:'baseline-chart.tsx',loader:'tsx'},bundle:true,platform:'browser',format:'iife',outfile:path.join(temp,'chart.bundle.js'),define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'});
await fs.writeFile(path.join(temp,'chart.html'),'<!doctype html><meta charset="utf-8"><style>body{margin:0;background:white;color:#0f172a;font-family:Arial,sans-serif}main{width:1232px;padding:24px}h1{font-size:25px;margin:0 0 8px}p{font-size:14px;margin:5px 0}.legend{display:flex;gap:22px;margin:18px 0 22px;font-size:13px}.legend span{display:flex;align-items:center;gap:7px}.legend b{width:14px;height:14px;display:inline-block}h2{font-size:17px;margin:8px 0}section{margin:12px 0}.foot{font-size:12px;color:#475569}</style><div id="root"></div><script src="chart.bundle.js"></script>');
class CDP{
 constructor(url){this.ws=new WebSocket(url);this.id=0;this.pending=new Map();this.ready=new Promise((r,j)=>{this.ws.onopen=r;this.ws.onerror=j;});this.ws.onmessage=e=>{const m=JSON.parse(e.data),p=this.pending.get(m.id);if(p){this.pending.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);}};}
 async send(method,params={}){await this.ready;return new Promise((resolve,reject)=>{const id=++this.id;this.pending.set(id,{resolve,reject});this.ws.send(JSON.stringify({id,method,params}));});}
 async evaluate(expression){const r=await this.send('Runtime.evaluate',{expression,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;}
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){for(let i=0;i<150;i++){if(await fn())return;await pause(100);}throw Error('Chart rendering timeout');}
const browser=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+path.join(temp,'chart-chrome'),'--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','about:blank'],{windowsHide:true,stdio:'ignore'});
let c,b;
try{
 const portFile=path.join(temp,'chart-chrome/DevToolsActivePort');
 await wait(async()=>{try{return (await fs.stat(portFile)).size>0;}catch{return false;}});
 const port=(await fs.readFile(portFile,'utf8')).split('\n')[0];
 const version=await(await fetch('http://127.0.0.1:'+port+'/json/version')).json();b=new CDP(version.webSocketDebuggerUrl);
 const target=await(await fetch('http://127.0.0.1:'+port+'/json/new?about:blank',{method:'PUT'})).json();c=new CDP(target.webSocketDebuggerUrl);
 await c.send('Page.enable');await c.send('Runtime.enable');
 await c.send('Emulation.setDeviceMetricsOverride',{width:1280,height:1450,deviceScaleFactor:2,mobile:false});
 await c.send('Page.navigate',{url:pathToFileURL(path.join(temp,'chart.html')).href});
 await wait(()=>c.evaluate('window.__CHART_READY__&&document.querySelectorAll(".recharts-bar-rectangle").length===60'));
 const image=await c.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
 await fs.writeFile(path.join(out,'comparison.png'),Buffer.from(image.data,'base64'),{flag:'wx'});
 const surfaces=await c.evaluate('[...document.querySelectorAll("svg.recharts-surface")].map(e=>e.outerHTML)');assert.equal(surfaces.length,3);
 let svg='<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1370" viewBox="0 0 1280 1370"><rect width="1280" height="1370" fill="white"/><g font-family="Arial,sans-serif" fill="#0f172a"><text x="24" y="34" font-size="25">Count V2: five-disease baseline comparison</text><text x="24" y="60" font-size="14">Same historical TEST: 2,772 contexts per disease; lower is better.</text><text x="24" y="82" font-size="13">Final model has extra VALIDATION fit; use TRAIN-only columns for matched-fit comparisons.</text>';
 const colors=['#64748b','#0f766e','#2563eb','#d97706'];const labels=['Historical Mean / TRAIN','Poisson Regression / TRAIN','LightGBM / TRAIN only','LightGBM final / TRAIN+VAL'];
 labels.forEach((label,i)=>svg+='<rect x="'+(24+i*310)+'" y="103" width="13" height="13" fill="'+colors[i]+'"/><text x="'+(44+i*310)+'" y="115" font-size="12">'+label+'</text>');
 ['MAE (hospital encounters)','RMSE (hospital encounters)','Mean Poisson deviance (prediction floor 1e-12)'].forEach((title,i)=>{svg+='<text x="24" y="'+(154+i*385)+'" font-size="17">'+title+'</text><g transform="translate(24,'+(165+i*385)+')">'+surfaces[i]+'</g>';});
 svg+='<text x="24" y="1325" font-size="12">Selected demo IDs169,170,165,6,176; not a random sample of221 models.</text><text x="24" y="1347" font-size="12">Overlapping H14 targets; descriptive comparison, no significance or clinical reliability claim.</text></g></svg>';
 await fs.writeFile(path.join(out,'comparison.svg'),svg,{flag:'wx'});
 console.log('Recharts PNG/SVG exported offline;60 bars; no app server/source used.');
}finally{if(c)c.ws.close();if(b){await b.send('Browser.close').catch(()=>{});b.ws.close();}await Promise.race([new Promise(r=>browser.once('exit',r)),pause(5000)]);if(browser.exitCode===null)browser.kill();}
