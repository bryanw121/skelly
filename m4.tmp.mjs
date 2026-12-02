import { chromium } from 'playwright';
import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path';
const T={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'};
const srv=createServer((q,r)=>{let f=join('dist',decodeURIComponent(new URL(q.url,'http://x').pathname));if(existsSync(f)&&statSync(f).isDirectory())f=join(f,'index.html');if(!existsSync(f)){r.statusCode=404;return r.end();}r.setHeader('content-type',T[extname(f)]??'application/octet-stream');r.end(readFileSync(f));}).listen(5199);
const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
for (const [name,vp,url] of [['phone-sports',{width:390,height:844},'/?view=openplay&layout=map'],['phone-events',{width:390,height:844},'/?view=events&layout=map'],['desk-events',{width:1280,height:800},'/?view=events'],['desk-sports',{width:1280,height:800},'/?view=openplay']]) {
  const ctx=await b.newContext({viewport:vp,geolocation:{latitude:30.40,longitude:-97.72},permissions:['geolocation']});
  await ctx.addInitScript(()=>localStorage.setItem('skelly.locationOn','1'));
  const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  await p.goto('http://localhost:5199'+url); await p.waitForTimeout(4000);
  console.log(name, await p.evaluate(()=>{const y=document.querySelector('.you');const r=y?.getBoundingClientRect();return {you:document.querySelectorAll('.you').length, pins:document.querySelectorAll('#map .pin').length, place:document.getElementById('placeBtn').textContent, r:r&&[Math.round(r.x),Math.round(r.y),r.width], vis:y&&getComputedStyle(y).visibility}}), errs);
  await ctx.close();
}
await b.close();srv.close();
