import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
for (const page of ['portal','admin']) {
  for (const match of readFileSync('dist/'+page+'.html','utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(match[1]);
}
const bundle = await build({entryPoints:['src/index.ts'],write:false,format:'esm',bundle:true});
const payment={id:'pay_A',order_id:'order_A',status:'authorized',amount:50000,currency:'INR',amount_refunded:0,captured:false};
let emails=0;
const sqlite = new DatabaseSync(':memory:');
const db = {
 prepare(sql) {
   const stmt=sqlite.prepare(sql);
   let params=[];
   return {
     bind(...args){params=args;return this},
     first(){return stmt.get(...params) ?? null},
     all(){return {results:stmt.all(...params)}},
     run(){return {meta:stmt.run(...params)}}
   };
 }
};
const env={DB:db,RAZORPAY_KEY_ID:'test',RAZORPAY_KEY_SECRET:'secret',RAZORPAY_WEBHOOK_SECRET:'hook',RESEND_API_KEY:'test',EMAIL_FROM:'test@example.com'};
const {default:app}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const original=globalThis.fetch;
globalThis.fetch=async url=>{
  const req=new Request(url);
  if(req.url.includes('resend.com')) {emails++;return Response.json({id:'message'});}
  if(req.url.endsWith('/orders')) return Response.json({id:'order_A',amount:50000,currency:'INR'});
  return Response.json(req.url.endsWith('/payments')?{items:[payment]}:payment);
};
try {
 for(const file of readdirSync('migrations').sort()) sqlite.exec(readFileSync('migrations/'+file,'utf8'));
 const catalog=readFileSync('.wrangler/catalog.sql','utf8');
 sqlite.exec(catalog);
 sqlite.exec(catalog);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM pack_items').get().n,48);
 const completeSql=readFileSync('.wrangler/complete.sql','utf8');
 sqlite.exec(completeSql);
 sqlite.exec(completeSql);
 assert.equal(sqlite.prepare("SELECT count(*) n FROM pack_items WHERE pack_id='complete'").get().n,58);
 assert.equal(readdirSync('dist/wall-signs').filter(name=>name.endsWith('.png')).length,0);
 const samples=JSON.parse(readFileSync('dist/samples/index.json','utf8'));
 for(const {id,item_type} of sqlite.prepare('SELECT id,item_type FROM pack_items').all()){
   const sample=samples[id.replace(/^complete-/,'')];
   assert.ok(sample?.label, 'Missing sample for '+id);
   if(['pdf','pptx'].includes(item_type)){
     assert.equal(sample.locked.length,3);
     for(const path of sample.locked){
       assert.match(path,/^\/samples\/[a-f0-9]+-[123]\.webp$/);
       assert.ok(readFileSync('dist'+path).length);
     }
   }
   if(item_type==='xlsx'){assert.equal(sample.shown,4);assert.ok(!sample.lines);}
   if(['pdf','image','xlsx'].includes(item_type)){
     assert.match(sample.src,/^\/(samples|wall-signs)\/(locked-)?[a-f0-9]+\.webp$/);
     assert.ok(readFileSync('dist'+sample.src).length);
   } else {
     assert.equal(sample.lines.length,1);
   }
 }
 assert.deepEqual(readdirSync('dist/wall-signs').sort(),Array.from({length:10},(_,i)=> (i<2?'':'locked-')+(i+1)+'.webp').sort());
 const run=sql=>db.prepare(sql).run();
 const one=sql=>db.prepare(sql).first();
 const hash=createHash('sha256').update('token').digest('hex');
 await run("INSERT INTO users VALUES ('u','test@example.org',NULL,NULL,'user',1)");
 await run("INSERT INTO sessions VALUES ('s','u','"+hash+"',9999999999999,1)");
 const request=(path,data,headers={cookie:'fa_session=token'})=>app.request('https://example.org/api/'+path,{method:data?'POST':'GET',headers,body:data?JSON.stringify(data):undefined},env);
 const json=async(path,data)=>{const r=await request(path,data);assert.equal(r.status,200,path);return r.json()};
 assert.equal((await json('packs')).packs.length,0);
 await run("UPDATE packs SET price_paise=50000, is_published=1,validity_days=10 WHERE id='horeca'");
 const file=await one("SELECT * FROM pack_items WHERE pack_id='horeca' ORDER BY file_size DESC LIMIT 1");
 const url='packs/horeca/items/'+file.id+'/content?download=1';
 assert.equal((await request(url,undefined,{})).status,401);
 assert.equal((await request(url)).status,403);
 await json('payments/create-order',{packId:'horeca'});
 const sign=(key,data)=>createHmac('sha256',key).update(data).digest('hex');
 const verify={razorpay_order_id:'order_A',razorpay_payment_id:'pay_A',razorpay_signature:sign('secret','order_A|pay_A')};
 assert.equal((await request('payments/verify',{...verify,razorpay_signature:'bad'})).status,400);
 assert.equal((await json('payments/verify',verify)).status,'pending');
 assert.equal((await request(url)).status,403);
 assert.equal((await request('webhooks/razorpay',{event:'order.paid'},{'X-Razorpay-Signature':'bad'})).status,400);
 const hook=async event=>{
  const data={event,payload:{payment:{entity:payment}}};
  assert.equal((await request('webhooks/razorpay',data,{'X-Razorpay-Signature':sign('hook',JSON.stringify(data))})).status,200);
 };
 payment.status='failed';await hook('payment.failed');
 const history=async()=> (await json('payments/history')).orders[0];
 assert.equal((await history()).status,'failed');
 payment.status='captured';payment.captured=true;
 payment.amount=100;
 const log=console.error;
 try {
   console.error=()=>{};
   assert.equal((await request('payments/verify',verify)).status,500);
 } finally {console.error=log;}
 assert.equal((await request(url)).status,403);
 payment.amount=50000;
 assert.equal((await json('payments/'+(await history()).id+'/check',{})).status,'paid');
 const grant=()=>one('SELECT * FROM entitlements');
 const before=await grant();
 assert.equal(before.expires_at,null);
 assert.equal((await json("packs/horeca")).pack.validityDays,null);
 await hook('order.paid');await hook('payment.captured');await json('payments/verify',verify);
 assert.deepEqual(await grant(),before);assert.equal(emails,1);
 const signs=sqlite.prepare("SELECT id,sort_order FROM pack_items WHERE pack_id='complete' AND item_type='image'").all();
 assert.equal(signs.length,10);
 const signPath=id=>'packs/complete/items/'+id+'/content?download=1';
 for(const {id} of signs){
   assert.equal((await request(signPath(id),undefined,{})).status,401);
   assert.equal((await request(signPath(id))).status,403);
 }
 await run("INSERT INTO entitlements VALUES ('sign-test','u','complete',NULL,1,NULL)");
 const ordered=(await json('packs/complete')).items;
 assert.equal(ordered.findIndex(item=>item.itemType==='image'),48);
 assert.ok(ordered.slice(48).every(item=>item.itemType==='image'));
 for(const {id,sort_order} of signs){
   assert.equal((await request(signPath(id).split('?')[0])).status,400);
   const download=await request(signPath(id));
   assert.equal(download.status,200);
   assert.match(download.headers.get('content-disposition'),/attachment.*png/);
   assert.deepEqual(Buffer.from(await download.arrayBuffer()),readFileSync('private/wall-signs/'+sort_order+'.png'));
 }
 await run("DELETE FROM entitlements WHERE id='sign-test'");
 assert.equal((await request(signPath(signs[0].id))).status,403);
 const response=await request(url);
 assert.match(response.headers.get('content-disposition'),/xlsx|pptx/);
 assert.equal(createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex'),file.r2_key);
 payment.amount_refunded=500;await hook('refund.processed');
 assert.equal((await history()).status,'partially refunded');assert.deepEqual(await grant(),before);
 payment.amount_refunded=50000;payment.status='refunded';await hook('refund.processed');
 assert.equal((await history()).status,'refunded');assert.equal(await grant(),null);
 assert.equal((await request(url)).status,403);
 payment.amount_refunded=0;payment.status='captured';
 await hook('payment.captured');
 assert.equal(await grant(),null);
 assert.equal((await history()).status,'refunded');
 console.log('Passed checkout, access, recovery, receipt, retries, refunds, and PowerPoint checksum');
}finally{globalThis.fetch=original;sqlite.close()}

