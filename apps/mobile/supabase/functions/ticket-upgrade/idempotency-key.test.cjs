// A→B, B→A, A→B within Stripe's 24-hour key window must produce three keys:
// the third upgrade can never replay the first, already succeeded, PaymentIntent.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'index.ts'),'utf8');
const start=source.indexOf('export function upgradeIdempotencyKey(');
const end=source.indexOf('\n}\n',start)+3;
assert.ok(start>0,'upgradeIdempotencyKey is exported from ticket-upgrade');
const mod={};vm.runInNewContext(ts.transpileModule(source.slice(start,end),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:mod});
const {upgradeIdempotencyKey}=mod;

test('an upgrade round trip never repeats a key',()=>{
 // The webhook rewrites the tier, PaymentIntent and paid amount after each upgrade.
 const original={id:'t1',ticket_type_id:'A',stripe_payment_intent_id:'pi_buy',purchase_amount_cents:2000};
 const first=upgradeIdempotencyKey(original,'B',1000);
 const afterFirst={...original,ticket_type_id:'B',stripe_payment_intent_id:'pi_up1',purchase_amount_cents:3000};
 const second=upgradeIdempotencyKey(afterFirst,'A',1000);
 const afterSecond={...afterFirst,ticket_type_id:'A',stripe_payment_intent_id:'pi_up2',purchase_amount_cents:4000};
 const third=upgradeIdempotencyKey(afterSecond,'B',1000);
 assert.equal(new Set([first,second,third]).size,3);
 assert.notEqual(first,third);
});
test('a retry of the same upgrade before it completes reuses its key',()=>{
 const ticket={id:'t1',ticket_type_id:'A',stripe_payment_intent_id:'pi_buy',purchase_amount_cents:2000};
 assert.equal(upgradeIdempotencyKey(ticket,'B',1000),upgradeIdempotencyKey({...ticket},'B',1000));
});
