import {chromium} from 'playwright'
const b=await chromium.launch({channel:'chrome'})
try {
const p=await b.newPage({viewport:{width:1230,height:660}})
p.on('console',m=>console.log(m.text().slice(0,1000)))
p.on('pageerror',console.error)
await p.goto('http://localhost:5173/')
await p.waitForSelector('#loading',{state:'detached'})
await p.getByTitle('Red Diamond').click()
await p.getByText('Detail').click()
await p.addStyleTag({content:'header,footer,.title{display:none}'})
await p.waitForTimeout(1700)
await p.screenshot({path:'after.png'})
} finally{await b.close()}
