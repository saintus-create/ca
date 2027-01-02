import {chromium} from '@playwright/test'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
const require=createRequire(import.meta.url)
const base='http://127.0.0.1:3342'
await mkdir('reports/material-ui',{recursive:true})
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-p','3342','-H','127.0.0.1'],{cwd:process.cwd(),env:{...process.env,CA_LIVE_STATUTES:'false',CA_ENABLE_SHARED_KEYS:'false'},stdio:'pipe'})
let logs='';server.stdout.on('data',d=>logs+=d);server.stderr.on('data',d=>logs+=d)
try {
 for(let i=0;i<100;i++){try{if((await fetch(base)).ok)break}catch{};await new Promise(r=>setTimeout(r,250))}
 const browser=await chromium.launch({headless:true})
 try {
   for(const width of [1440,390]) for(const theme of ['light','dark']){
     const ctx=await browser.newContext({viewport:{width,height:900},colorScheme:theme})
     const page=await ctx.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error') console.log('browser error',m.text().slice(0,250))})
     const axe=async(label)=>{
       await page.waitForTimeout(350)
       if(!await page.evaluate(()=>!!window.axe))await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')})
       const v=await page.evaluate(async()=>{const a=await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return a.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))})
       console.log(width,theme,label,JSON.stringify(v))
       assert.equal(v.length,0,JSON.stringify(v))
     }
     const noOverflow=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow')
     await page.goto(base,{waitUntil:'networkidle'});await page.getByRole('heading',{name:'Start with the law.'}).waitFor()
     assert.ok(await page.locator('.MuiButton-root').count()>5)
     await noOverflow();await axe('home');await page.screenshot({path:'reports/material-ui/ca-mui-home-'+width+'-'+theme+'.png',fullPage:true})
     if(width===390){
       await page.getByRole('button',{name:'Open conversation history'}).click()
       await page.getByText('Research history',{exact:true}).waitFor()
       await page.keyboard.press('Escape')
     }
     await page.getByRole('button',{name:'Configure API keys',exact:true}).click()
     await page.getByRole('dialog',{name:'API keys'}).waitFor()
     await axe('settings')
     await page.getByRole('button',{name:'Cancel',exact:true}).click()
     await page.getByRole('textbox',{name:'Legal research question'}).fill('Family Code 6203')
     await page.getByRole('button',{name:'Send message'}).click()
     await page.getByText('Corpus-only result.',{exact:false}).first().waitFor({timeout:45000})
     assert.ok(await page.getByText('FAM § 6203',{exact:false}).count())
     await noOverflow();await axe('answer');await page.screenshot({path:'reports/material-ui/ca-mui-answer-'+width+'-'+theme+'.png',fullPage:true})
     await page.getByRole('button',{name:'Start a new chat'}).click()
     await page.getByRole('heading',{name:'Start with the law.'}).waitFor()
     await page.goto(base+'/corpus',{waitUntil:'networkidle'})
     await page.getByRole('combobox',{name:'Collection'}).selectOption('FAM')
     await page.getByRole('textbox',{name:'Search the selected legal sources'}).fill('Family Code 6203')
     await page.getByRole('button',{name:'Search',exact:true}).click()
     await page.getByRole('heading',{name:'FAM § 6203',exact:true}).first().waitFor({timeout:45000})
     await noOverflow();await axe('corpus');await page.screenshot({path:'reports/material-ui/ca-mui-corpus-'+width+'-'+theme+'.png',fullPage:false})
     await page.getByRole('button',{name:/Read (record text|retrieved excerpt)/}).first().click()
     await page.getByRole('button',{name:'Toggle color theme'}).click()
     await page.waitForTimeout(250)
     await page.goto(base+'/method',{waitUntil:'networkidle'})
     await page.getByRole('heading',{name:'Research method',exact:true}).waitFor()
     await noOverflow();await axe('method')
     assert.equal(errors.length,0,errors.join('; '));console.log('PASS',width,theme)
     await ctx.close()
   }
 }finally{await browser.close()}
}finally{server.kill();console.log(logs.slice(-1200))}
