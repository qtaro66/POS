function tools({page,button,setup}) {
 const path='/api/v1/ordering/store-lifecycle',main=()=>page.getByRole('main',{name:'ร้านและกะ',exact:true})
 const operation=()=>page.getByRole('dialog').filter({has:page.locator('#store-operation-title')}),retirement=()=>page.getByRole('dialog').filter({has:page.locator('#store-retirement-title')})
 const recorded=()=>page.getByRole('dialog',{name:'ผลปิดกะที่บันทึกไว้',exact:true})
 async function enter(){await button('ร้านและกะ').click();await main().getByRole('button',{name:'ตรวจสอบสถานะร้าน',exact:true}).waitFor();await page.waitForFunction(()=>!document.querySelector('.store-workspace > header button')?.disabled)}
 async function open(name){await main().getByRole('button',{name,exact:true}).click();await operation().waitFor()}
 async function submit(name,amount){const d=operation();if(amount!==undefined)await d.getByRole('spinbutton').fill(String(amount));await d.getByLabel('ยืนยัน PIN',{exact:true}).fill(setup.pin);await d.getByRole('button',{name:'ยืนยัน'+name,exact:true}).click()}
 async function execute(name,amount){await open(name);await submit(name,amount);await main().getByText(name+'สำเร็จ',{exact:true}).waitFor()}
 async function pending(){return page.evaluate(()=>Object.entries(localStorage).filter(([key])=>key.startsWith('pos-store-lifecycle:')).map(([key,value])=>({key,value})))}
 const command=url=>url.pathname===path
 async function unsent(){await page.route(command,route=>route.abort('failed'));await open('ปิดกะ');await submit('ปิดกะ');await operation().getByRole('button',{name:'กลับ',exact:true}).click();await page.unroute(command);return pending()}
 async function hold(matcher){let start,finish,release;const seen=new Promise(r=>{start=r}),delivered=new Promise(r=>{finish=r}),wait=new Promise(r=>{release=r});let first=true
  await page.route(matcher,async route=>{if(!first)return route.continue();first=false;try{const response=await route.fetch();start(response.status());await wait;try{await route.fulfill({response})}catch{/* The locked client's request has been cancelled. */}}catch{start(0)}finally{finish()}})
  return{seen,delivered,release,matcher}
 }
 return{path,main,operation,retirement,recorded,enter,open,submit,execute,pending,unsent,hold,command}
}
module.exports={tools}
