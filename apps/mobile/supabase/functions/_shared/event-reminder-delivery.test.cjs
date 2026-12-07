const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const ts=require('typescript');
function harness(opts={}) {
 const receipt={id:'receipt-1',source_kind:'member_comp',event_id:7,recipient_auth_id:'member',guest_email:null,ticket_ids:['ticket-1','ticket-2'],lease_token:'lease',...opts.receipt};
 const tickets=opts.tickets||receipt.ticket_ids.map(id=>({id,event_id:7,user_id:receipt.recipient_auth_id,guest_email:receipt.guest_email,status:'active',guest_lookup_token:'private-'+id,ticket_type:{name:'Influencer'}}));
 const calls=[],emails=[],templates=[];let payload=opts.payload||null;let outcome=null;let claimed=0;
 const queries=[]; const db={from(table){let filters=[],max=200;const q={select(columns){queries.push({table,columns});return q},in(k,vs){filters.push(r=>vs.includes(r[k]));return q},eq(k,v){filters.push(r=>r[k]===v);return q},gt(k,v){filters.push(r=>r[k]>v);return q},order(){return q},range(a,b){max=Math.min(b-a+1,opts.cap||200);return q},maybeSingle(){return q},then(resolve){return Promise.resolve({data:table==='order_addons'?(opts.addons||[]).filter(r=>filters.every(f=>f(r))).sort((a,b)=>a.id.localeCompare(b.id)).slice(0,max):table==='ticket_receipt_outbox'?(opts.pendingRows||[]):table==='tickets'?tickets:table==='events'?{id:7,title:'Synthetic Night',status:'published',start_date:new Date(Date.now()+180*60000).toISOString(),...opts.event}:opts.account===null?null:{email:'member@example.test',emailVerified:true,...opts.account},error:opts.readError||(table==='order_addons'&&opts.addonReadError)?{code:'offline'}:null}).then(resolve)}};return q;},async rpc(name,args){calls.push({name,args});if(name==='claim_event_reminders'){claimed++;return{data:opts.queueError?null:opts.unclaimed?[]:[{...receipt,provider_payload:payload}],error:opts.queueError?{}:null}}if(name==='prepare_event_reminder'){if(opts.prepareFails)return{error:{}};payload ||=args.p_payload;return{data:{ok:true,payload}}}if(name==='complete_event_reminder'){outcome=args;if(opts.stampFails)return{error:{}};return{data:true}}throw Error(name)}};
 // The Sneaky Lynk rules are the real modules; only the template and the provider are stand-ins.
 const shared={};for(const file of ['event-access.ts','event-lynk-no-show.ts']){const out={};new Function('require','exports',ts.transpileModule(fs.readFileSync(path.join(__dirname,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(name=>shared[name],out);shared['./'+file]=out;}
 const mod={exports:{}};const source=ts.transpileModule(fs.readFileSync(path.join(__dirname,'event-reminder-delivery.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','module','exports','Deno',source)(name=>shared[name]||({ticketConfirmation:p=>{templates.push(p);return{subject:'ticket',html:JSON.stringify(p)}},sendResendEmail:async p=>{emails.push(p);if(opts.sendFails)throw Error('private provider error');return opts.noReceipt?null:opts.blankReceipt?'   ':'message-1'}}),mod,mod.exports,{env:{get:k=>k==='PUBLIC_SITE_URL'?'https://offline.test':k==='RESEND_FROM_EMAIL'?'DVNT <noreply@example.test>':''}});
 return {...mod.exports,db,calls,emails,templates,queries,get payload(){return payload},get outcome(){return outcome},get claimed(){return claimed}};
}
test('member bundle groups two exact tickets into one authenticated receipt, no QR or guest access',async()=>{const h=harness();const [r]=await h.deliverEventReminders(h.db,['receipt-1']);assert.equal(r.status,'delivered');assert.equal(h.emails.length,1);assert.equal(h.templates[0].tickets.length,2);assert.equal(h.templates[0].claimUrl,null);assert.deepEqual(h.templates[0].tickets.map(t=>t.lookupUrl),['https://offline.test/ticket/ticket-1','https://offline.test/ticket/ticket-2']);assert.ok(!JSON.stringify(h.emails).includes('private-'));assert.equal(h.emails[0].idempotencyKey,'event-reminder:v1:receipt-1');assert.equal(h.outcome.p_outcome,'sent');});
test('guest bundle preserves each separate guest link and has no account requirement',async()=>{const h=harness({receipt:{recipient_auth_id:null,guest_email:'guest@example.test',source_kind:'guest_comp'}});const [r]=await h.deliverEventReminders(h.db,['receipt-1']);assert.equal(r.status,'delivered');assert.equal(h.emails[0].to,'guest@example.test');assert.ok(h.templates[0].tickets.every(t=>t.lookupUrl.includes('/public/tickets/guest/')));assert.equal(h.templates[0].guestNudge,true);});
for(const account of [null,{email:''},{emailVerified:false}])test(`missing/unverified member email is explicit and never sent ${JSON.stringify(account)}`,async()=>{const h=harness({account});assert.equal((await h.deliverEventReminders(h.db,['receipt-1']))[0].status,'not_available');assert.equal(h.emails.length,0);assert.equal(h.outcome.p_outcome,'suppressed')});
for(const status of ['void','refunded','transfer_pending'])test(`terminal/in-flight ticket ${status} cannot leak credential`,async()=>{const h=harness({tickets:[{id:'ticket-1',user_id:'member',status},{id:'ticket-2',user_id:'member',status:'active'}]});assert.equal((await h.deliverEventReminders(h.db,['receipt-1']))[0].status,'not_available');assert.equal(h.emails.length,0)});
test('wrong new owner suppresses entire old receipt rather than partial bundle',async()=>{const h=harness({tickets:[{id:'ticket-1',user_id:'new-owner',status:'active'},{id:'ticket-2',user_id:'member',status:'active'}]});assert.equal((await h.deliverEventReminders(h.db,['receipt-1']))[0].status,'not_available');assert.equal(h.emails.length,0)});
for(const status of ['cancelled','deleted'])test(`event ${status} never sends`,async()=>{const h=harness({event:{status}});assert.equal((await h.deliverEventReminders(h.db,['receipt-1']))[0].status,'not_available');assert.equal(h.emails.length,0)});
for(const opts of [{sendFails:true},{noReceipt:true},{blankReceipt:true},{prepareFails:true},{readError:true}])test(`failure preserves issued tickets and safely reports ${JSON.stringify(opts)}`,async()=>{const h=harness(opts);const [r]=await h.deliverEventReminders(h.db,['receipt-1']);assert.equal(r.status,'failed');assert.equal(h.outcome.p_outcome,'retry');assert.ok(!h.calls.some(c=>/issue|transfer|claim_comp/.test(c.name)));assert.ok(!JSON.stringify(r).includes('private provider'));});
test('provider acceptance then stamp outage retries exact frozen payload and same key',async()=>{const h=harness({stampFails:true});assert.equal((await h.deliverEventReminders(h.db,['receipt-1']))[0].status,'delivered');await h.deliverEventReminders(h.db,['receipt-1']);assert.equal(h.templates.length,1);assert.deepEqual(h.emails[0],h.emails[1]);});
test('changed recipient email after payload freeze suppresses rather than new destination send',async()=>{const h=harness({payload:{to:'old@example.test',from:'sender',subject:'x',html:'x',ticket_ids:['ticket-1','ticket-2']}});assert.equal((await h.deliverEventReminders(h.db,['receipt-1']))[0].status,'not_available');assert.equal(h.emails.length,0)});
test('claim queue failure throws before any send',async()=>{const h=harness({queueError:true});await assert.rejects(()=>h.deliverEventReminders(h.db,['receipt-1']));assert.equal(h.emails.length,0)});

test('past retry deadline suppresses before provider send',async()=>{const h=harness({receipt:{delivery_deadline:'2020-01-01T00:00:00Z'}});assert.equal((await h.deliverEventReminders(h.db,['receipt-1']))[0].status,'not_available');assert.equal(h.emails.length,0)});
test('guest frozen lookup token rotated since firstattempt cannot be sent again',async()=>{const h=harness({receipt:{recipient_auth_id:null,guest_email:'guest@example.test',source_kind:'guest_comp'},payload:{to:'guest@example.test',from:'sender',subject:'x',html:'x',ticket_ids:['ticket-1','ticket-2'],guest_lookup_tokens:['old-token','old-token2']}});assert.equal((await h.deliverEventReminders(h.db,['receipt-1']))[0].status,'not_available');assert.equal(h.emails.length,0)});
for (const minutes of [149,211]) test(`outside original band ${minutes} minutes suppresses`,async()=>{const h=harness({event:{start_date:new Date(Date.now()+minutes*60000).toISOString()}});assert.equal((await h.deliverEventReminders(h.db))[0].status,'not_available');assert.equal(h.emails.length,0)});
test('frozen body still requires live lease prepare before resend',async()=>{const h=harness({prepareFails:true,payload:{to:'member@example.test',from:'sender',subject:'x',html:'x',ticket_ids:['ticket-1','ticket-2']}});assert.equal((await h.deliverEventReminders(h.db))[0].status,'failed');assert.equal(h.emails.length,0);assert.ok(h.calls.some(c=>c.name==='prepare_event_reminder'))});
test('reminder date uses event timezone, not server timezone',async()=>{const h=harness({event:{event_tz:'America/New_York'}});await h.deliverEventReminders(h.db);assert.match(h.templates[0].dateLine,/E[DS]T/)});
test('invalid event timezone safely falls back to explicit UTC',async()=>{const h=harness({event:{event_tz:'Invalid/Zone'}});await h.deliverEventReminders(h.db);assert.match(h.templates[0].dateLine,/UTC/)});

const addon=(id,patch={})=>({id,event_id:7,user_id:'member',status:'unfulfilled',quantity:1,ticket_addon:{name:'Coat Check'},variant:null,qr_token:'never-email-addon-secret',...patch});
test('separate bound and unbound add-ons are named with owner-authenticated access, not counted as tickets',async()=>{
 const h=harness({addons:[addon('a',{ticket_id:'ticket-1'}),addon('b',{ticket_id:null,quantity:2,variant:{name:'Large'}})]});
 assert.equal((await h.deliverEventReminders(h.db))[0].status,'delivered');
 assert.equal(h.templates[0].tickets.length,2);assert.equal(h.templates[0].addons.length,2);
 assert.deepEqual(h.templates[0].addons.map(a=>[a.name,a.quantity,a.lookupUrl]),[['Coat Check',1,'https://offline.test/ticket/ticket-1'],['Coat Check',2,'https://offline.test/ticket/ticket-1']]);
 assert.deepEqual(h.payload.addon_ids,['a','b']);assert.ok(!JSON.stringify(h.emails).includes('never-email-addon-secret'));
 assert.ok(h.queries.filter(q=>q.table==='order_addons').every(q=>!q.columns.includes('qr_')));
});
test('add-on query excludes other owners/events and refunded purchases; preserves fulfilled status',async()=>{
 const h=harness({addons:[addon('a',{user_id:'other'}),addon('b',{event_id:8}),addon('c',{status:'refunded'}),addon('d',{status:'redeemed'}),addon('e',{status:'fulfilled'})]});
 await h.deliverEventReminders(h.db);assert.deepEqual(h.templates[0].addons.map(a=>a.status),['redeemed','fulfilled']);assert.deepEqual(h.payload.addon_ids,['d','e']);
});
test('add-on traversal does not silently stop at a lower server row cap',async()=>{
 const h=harness({addons:[addon('a'),addon('b'),addon('c')],cap:1});await h.deliverEventReminders(h.db);assert.equal(h.templates[0].addons.length,3);
});
test('guest reminders do not query account-owned add-ons or promise inaccessible addon links',async()=>{
 const h=harness({receipt:{recipient_auth_id:null,guest_email:'guest@example.test'},addons:[addon('a')]});await h.deliverEventReminders(h.db);assert.equal(h.templates[0].addons.length,0);assert.ok(!h.queries.some(q=>q.table==='order_addons'));
});
test('add-on read outage retries instead of silently omitting purchases',async()=>{
 const h=harness({addonReadError:true});assert.equal((await h.deliverEventReminders(h.db))[0].status,'failed');assert.equal(h.emails.length,0);assert.equal(h.outcome.p_outcome,'retry');
});
test('frozen reminder retains exact addon body after new purchase and safely suppresses after refund',async()=>{
 const addons=[addon('a')];const opts={addons,stampFails:true};const h=harness(opts);await h.deliverEventReminders(h.db);addons.push(addon('b'));await h.deliverEventReminders(h.db);assert.deepEqual(h.emails[0],h.emails[1]);assert.equal(h.templates.length,1);
 opts.stampFails=false;addons[0].status='refunded';assert.equal((await h.deliverEventReminders(h.db))[0].status,'not_available');assert.equal(h.emails.length,2);assert.equal(h.outcome.p_error,'addons_no_longer_owned_or_valid');
});
test('legacy frozen reminder is unchanged and does not newly query addons',async()=>{
 const payload={to:'member@example.test',from:'sender',subject:'legacy',html:'legacy',ticket_ids:['ticket-1','ticket-2']};const h=harness({payload,addonReadError:true});await h.deliverEventReminders(h.db);assert.equal(h.emails[0].html,'legacy');assert.ok(!h.queries.some(q=>q.table==='order_addons'));
});
test('actual email template separates addons, escapes purchase labels, and links without QR credentials',()=>{
 const cache=new Map();function load(file){if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;new Function('require','exports',source)(name=>load(path.resolve(path.dirname(file),name)),exports);return exports;}
 const {ticketConfirmation}=load(path.join(__dirname,'email/templates.ts'));
 const {html}=ticketConfirmation({eventTitle:'Fixture Night',claimUrl:null,tickets:[{tierLabel:'Admission',lookupUrl:'https://offline.test/ticket/one'}],addons:[{name:'Coat <Check>',variant:'A & B',quantity:2,status:'unfulfilled',lookupUrl:'https://offline.test/ticket/one'},{name:'Drink',quantity:1,status:'redeemed',lookupUrl:'https://offline.test/ticket/one'}]});
 assert.match(html,/Your add-ons/);assert.match(html,/Coat &lt;Check&gt; · A &amp; B × 2/);assert.match(html,/Already redeemed/);assert.match(html,/View your add-on in app/);assert.ok(!html.includes('api.qrserver.com'));assert.ok(!html.includes('Ticket 2 of'));assert.ok(!html.includes('<Check>'));
 const legacy=ticketConfirmation({eventTitle:'Fixture Night',claimUrl:null,tickets:[]}).html;assert.ok(!legacy.includes('Your add-ons'));
});

const sneakyLynk={location_type:'virtual',lynk_room_id:'room-7',ticketing_enabled:true};
const realTemplates=()=>{const cache=new Map();function load(file){if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;new Function('require','exports',source)(name=>load(path.resolve(path.dirname(file),name)),exports);return exports;}return load(path.join(__dirname,'email/templates.ts'));};
test('a Sneaky Lynk event reminder links the event page as the place to join and states the no-show refund',async()=>{
 const h=harness({event:sneakyLynk});assert.equal((await h.deliverEventReminders(h.db))[0].status,'delivered');
 const {joinLink}=h.templates[0];assert.equal(joinLink.url,'https://offline.test/e/7');assert.equal(joinLink.label,'Open the event page');
 assert.match(joinLink.note,/The event page is where you join once the host starts\./);
 assert.match(joinLink.note,/If the host has not started within 15 minutes of the start time, the event is cancelled and your ticket is refunded automatically\./);
 assert.ok(h.queries.some(q=>q.table==='events'&&['location_type','lynk_room_id','ticketing_enabled'].every(c=>q.columns.includes(c))));
 const guest=harness({event:sneakyLynk,receipt:{recipient_auth_id:null,guest_email:'guest@example.test'}});await guest.deliverEventReminders(guest.db);assert.equal(guest.templates[0].joinLink.url,'https://offline.test/e/7');
 const {html}=realTemplates().ticketConfirmation(h.templates[0]);
 assert.equal(html.split('href="https://offline.test/e/7"').length-1,2,'one button: its Outlook and its standard anchor');
 assert.match(html,/Open the event page/);assert.match(html,/refunded automatically\./);
 assert.ok(html.indexOf('Open the event page')<html.indexOf('Tap to view your QR'),'the way in comes before the tickets');
});
test('a Sneaky Lynk event without ticketing gets the join link but is not promised a refund',async()=>{
 const h=harness({event:{...sneakyLynk,ticketing_enabled:false}});await h.deliverEventReminders(h.db);
 assert.equal(h.templates[0].joinLink.url,'https://offline.test/e/7');assert.ok(!/refund/.test(h.templates[0].joinLink.note));
});
test('a reminder for any other event is unchanged: no join link in the template input or the rendered email',async()=>{
 const expected=h=>({eventTitle:'Synthetic Night',flyerUrl:undefined,dominantColor:undefined,dateLine:h.templates[0].dateLine,location:undefined,toEmail:'member@example.test',guestNudge:false,claimUrl:null,manageUrl:'https://offline.test/my-tickets',subject:'Synthetic Night — starts in 3 hours',heading:"It's almost time.",preheader:'Synthetic Night starts soon — your tickets are inside.',greeting:'Synthetic Night starts in about 3 hours. Open your tickets below and have the QR ready at the door.',calendar:h.templates[0].calendar,summary:[{label:'Tickets',value:'2'}],addons:[],tickets:[{tier:'ga',tierLabel:'Influencer',lookupUrl:'https://offline.test/ticket/ticket-1'},{tier:'ga',tierLabel:'Influencer',lookupUrl:'https://offline.test/ticket/ticket-2'}]});
 const {ticketConfirmation}=realTemplates();
 for(const event of [{},{location_type:'physical',lynk_room_id:'room-7',ticketing_enabled:true},{location_type:'virtual',lynk_room_id:null,ticketing_enabled:true}]){
  const h=harness({event});await h.deliverEventReminders(h.db);
  assert.ok(!('joinLink' in h.templates[0]));assert.deepEqual(h.templates[0],expected(h));
  const html=ticketConfirmation(h.templates[0]).html;assert.ok(!html.includes('/e/7'));assert.ok(!html.includes('Open the event page'));
  assert.equal(html,ticketConfirmation({...h.templates[0],joinLink:null}).html);
 }
 const sneaky=harness({event:sneakyLynk});await sneaky.deliverEventReminders(sneaky.db);const {joinLink,greeting,...rest}=sneaky.templates[0];const {greeting:doorGreeting,...expectedRest}=expected(sneaky);assert.deepEqual(rest,expectedRest,'the Sneaky Lynk reminder differs only by its join link and greeting');assert.match(doorGreeting,/QR ready at the door/);assert.doesNotMatch(greeting,/QR|door to scan at\b.*QR/);assert.match(greeting,/join from the event page when the host starts/);
});
