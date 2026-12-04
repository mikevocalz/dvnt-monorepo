const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const tier='00000000-0000-0000-0000-000000000111';
const other='00000000-0000-0000-0000-000000000222';
const cart='00000000-0000-0000-0000-000000000333';

test('early bird prices guest, signed-in holds, grouped cart lines and free issuance under the same limits', async()=>{
 const db=new PGlite();
 try {
  await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE TABLE ticket_types(id uuid primary key,price_cents int,quantity_sold int,price_schedule jsonb,sub_allocations jsonb);
  CREATE TABLE tickets(ticket_type_id uuid,status text);
  CREATE TABLE ticket_holds(ticket_type_id uuid, quantity int, status text, expires_at timestamptz);
  CREATE TABLE cart_line_items(id serial,cart_id uuid,tier_id uuid,quantity int,unit_price_cents int);
  CREATE TABLE cart_holds(cart_id uuid,tier_id uuid,qty int,released bool, released_at timestamptz,expires_at timestamptz);
  CREATE FUNCTION public.ticket_type_current_price_cents(p_tier_id uuid) RETURNS integer LANGUAGE sql AS $$ SELECT price_cents FROM ticket_types WHERE id=p_tier_id $$;
  CREATE FUNCTION public.ticket_purchase_hold_atomic(uuid,integer,text,text,text,integer,text)
  RETURNS jsonb LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
    INSERT INTO ticket_holds VALUES ($1,$2,'active',now()+make_interval(secs=>$6));
    RETURN '{"ok":true}'::jsonb;
  END $$;
  CREATE FUNCTION public.cart_create_hold(p_cart_id uuid,p_hold_seconds integer,p_unlock_codes jsonb)
  RETURNS jsonb LANGUAGE plpgsql AS $$
  DECLARE v_line record; v_price integer;
  BEGIN
    PERFORM t.id FROM public.ticket_types t WHERE t.id IN (SELECT tier_id FROM public.cart_line_items WHERE cart_id=p_cart_id) ORDER BY t.id FOR UPDATE;
    UPDATE public.cart_holds SET released = true, released_at = now()
    WHERE cart_id=p_cart_id AND released = false;
    FOR v_line IN SELECT * FROM public.cart_line_items WHERE cart_id=p_cart_id ORDER BY id LOOP
      v_price := public.ticket_type_current_price_cents(v_line.tier_id);
      UPDATE public.cart_line_items SET unit_price_cents=v_price WHERE id=v_line.id;
      INSERT INTO cart_holds VALUES(p_cart_id,v_line.tier_id,v_line.quantity,false,NULL,now()+'10 minutes');
    END LOOP;
    RETURN '{"ok":true}'::jsonb;
  END $$;
  CREATE FUNCTION public.free_ticket_checkout_atomic(p_ticket_type_id uuid,p_order jsonb,p_ticket_rows jsonb)
  RETURNS jsonb LANGUAGE plpgsql AS $$
  DECLARE
    v_tier public.ticket_types%ROWTYPE;
    v_order record;
    v_quantity integer := 1;
  BEGIN
    SELECT * INTO v_tier FROM public.ticket_types WHERE id=p_ticket_type_id FOR UPDATE;
    SELECT (p_order->>'discount_cents')::integer AS discount_cents INTO v_order;
    IF v_tier.price_cents IS DISTINCT FROM (p_order->>'expected_unit_price_cents')::integer
     OR coalesce(v_order.discount_cents, 0)::bigint <>
        v_tier.price_cents::bigint * v_quantity THEN
    RETURN jsonb_build_object('ok', false, 'error', 'quote_changed');
  END IF;
    RETURN '{"ok":true}'::jsonb;
  END $$;
  INSERT INTO ticket_types VALUES
    ('${tier}',2500,0,'[]','[{"quantity":20,"price_cents":2000}]'),
    ('${other}',1300,0,'[]','[]');
  `);
  const select=async (f,args) => (await db.query(`SELECT ${f} AS result`,args)).rows[0].result;
  const quote=(id,qty)=>select('public.ticket_checkout_price($1,$2)',[id,qty]);
  const price=(unit_price_cents)=>({ok:true,unit_price_cents});
  const changed={ok:false,error:'quote_changed'};
  const lock=(cents,qty)=>select('public.ticket_purchase_hold_priced_atomic($1,$2,$3,$4,$5,$6,$7)',[tier,qty,cents,'mock-hold','viewer',null,600]);
  const free=(cents)=>select("public.free_ticket_checkout_atomic($1,$2,'[]')",[tier,{expected_unit_price_cents:cents,discount_cents:cents}]);
  const runCart=()=>select("public.cart_create_hold($1,600,'[]')",[cart]);
  const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261204210000_checkout_early_bird_pricing.sql'),'utf8');
  await db.exec(migration);
  assert.deepEqual(await quote(tier,1),price(2000));
  assert.deepEqual(await quote(other,6),price(1300));
  assert.deepEqual(await free(2000),{ok:true});
  assert.deepEqual(await free(2500),changed);
  assert.deepEqual(await lock(2500,1),changed);
  assert.deepEqual(await lock(2000,19),{ok:true});
  assert.deepEqual(await quote(tier,2),{ok:false,error:'price_band_limit',remaining:1});
  assert.deepEqual(await lock(2000,2),{ok:false,error:'price_band_limit',remaining:1});
  await db.query('INSERT INTO cart_line_items(cart_id,tier_id,quantity) VALUES($1,$2,1),($1,$2,1),($1,$3,1)',[cart,tier,other]);
  assert.deepEqual(await runCart(),{ok:false,error:'price_band_limit',remaining:1,tierId:tier});
  assert.equal((await db.query('SELECT count(*)::int AS n FROM cart_holds')).rows[0].n,0);
  await db.query('DELETE FROM cart_line_items WHERE id=2');
  assert.deepEqual(await runCart(),{ok:true});
  assert.deepEqual((await db.query('SELECT unit_price_cents FROM cart_line_items ORDER BY id')).rows,[{unit_price_cents:2000},{unit_price_cents:1300}]);
  assert.deepEqual(await quote(tier,1),price(2500));
  assert.deepEqual(await lock(2000,1),changed);
  // Refreshing the same cart must not count its own hold, or reprice it to $25.
  assert.deepEqual(await runCart(),{ok:true});
  assert.deepEqual((await db.query('SELECT unit_price_cents FROM cart_line_items WHERE id=1')).rows,[{unit_price_cents:2000}]);
  await db.query("UPDATE ticket_holds SET expires_at=now()-'1 second'::interval");
  assert.deepEqual(await quote(tier,1),price(2000));
  await db.query("INSERT INTO tickets SELECT $1,'active' FROM generate_series(1,19)",[tier]);
  assert.deepEqual(await quote(tier,1),price(2500));
  await db.query(`UPDATE ticket_types SET price_schedule='[{"effective_at":"2020-01-01T00:00:00Z","price_cents":3000}]' WHERE id=$1`,[tier]);
  assert.deepEqual(await quote(tier,3),price(3000));
  const grant=(role,fn)=>select('has_function_privilege($1,$2,\'EXECUTE\')',[role,fn]);
  assert.equal(await grant('anon','public.ticket_checkout_price(uuid,integer,uuid)'),false);
  assert.equal(await grant('authenticated','public.ticket_purchase_hold_priced_atomic(uuid,integer,integer,text,text,text,integer)'),false);
  assert.equal(await grant('service_role','public.ticket_checkout_price(uuid,integer,uuid)'),true);
 } finally { await db.close(); }
});
