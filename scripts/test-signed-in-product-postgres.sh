#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
p=${POSTGRES_BIN:-/opt/homebrew/opt/postgresql@18/bin}
root=$(mktemp -d /tmp/dvnt-linked-product.XXXXXX)
trap '"$p/pg_ctl" -D "$root/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$root"' EXIT
"$p/initdb" -D "$root/data" --no-sync --auth=trust -U postgres >/dev/null
"$p/pg_ctl" -D "$root/data" -l "$root/postgres.log" -o "-c listen_addresses='' -k $root" -w start >/dev/null
db=("$p/psql" -X -h "$root" -U postgres -qv ON_ERROR_STOP=1)
"${db[@]}" <<'SQL'
CREATE ROLE anon; CREATE ROLE authenticated;
CREATE TABLE public.ticket_types(id uuid PRIMARY KEY,event_id integer,category text,price_cents integer,is_active boolean,unlock_code text);
CREATE FUNCTION public.can_view_event(integer) RETURNS boolean LANGUAGE sql AS 'SELECT $1=7';
CREATE VIEW public.ticket_types_public WITH (security_invoker=true, security_barrier=true) AS SELECT id,event_id,category,price_cents FROM public.ticket_types WHERE is_active AND public.can_view_event(event_id);
GRANT SELECT ON public.ticket_types_public TO anon;
CREATE TABLE public.carts(id uuid PRIMARY KEY,event_id integer,user_id text);
CREATE TABLE public.cart_line_items(id uuid PRIMARY KEY,cart_id uuid,tier_id uuid,category text,quantity integer);
CREATE TABLE public.cart_holds(id uuid DEFAULT gen_random_uuid(),cart_id uuid,tier_id uuid,line_item_id uuid,qty integer,released boolean DEFAULT false);
CREATE TABLE public.ticket_holds(ticket_type_id uuid);
INSERT INTO ticket_types VALUES
('00000000-0000-4000-8000-000000000001',7,'admission',2500,true,NULL),
('00000000-0000-4000-8000-000000000002',7,'product',1500,true,'never-expose'),
('00000000-0000-4000-8000-000000000003',7,'product',1500,true,NULL),
('00000000-0000-4000-8000-000000000004',8,'admission',2300,true,NULL);
SQL
"${db[@]}" -f docs/admission-product-checkout/online-sale-mode.draft.sql
"${db[@]}" <<'SQL'
CREATE FUNCTION fixture_id(x integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-4000-8000-'||lpad(x::text,12,'0'))::uuid $$;
UPDATE ticket_types SET online_sale_mode='with_admission' WHERE id=fixture_id(2);
DO $$
BEGIN
 IF (SELECT count(*) FROM ticket_types_public)<>3
  OR (SELECT online_sale_mode FROM ticket_types_public WHERE id=fixture_id(3)) <> 'standalone'
  OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='ticket_types_public' AND column_name='unlock_code')
  OR NOT (SELECT reloptions @> ARRAY['security_invoker=true','security_barrier=true'] FROM pg_class WHERE oid='public.ticket_types_public'::regclass)
 THEN RAISE EXCEPTION 'public catalog regression'; END IF;
END $$;
-- 10 = valid member basket, 11 = no admission, 12 = guest, 13 = other event's
-- admission, 14 = linked item mislabeled, 15 = too many selected extras.
INSERT INTO carts VALUES
(fixture_id(10),7,'buyer'),(fixture_id(11),7,'buyer'),(fixture_id(12),7,NULL),
(fixture_id(13),7,'buyer'),(fixture_id(14),7,'buyer'),(fixture_id(15),7,'buyer');
INSERT INTO cart_line_items VALUES
(fixture_id(100),fixture_id(10),fixture_id(1),'admission',1),
(fixture_id(101),fixture_id(10),fixture_id(2),'product',1),
(fixture_id(111),fixture_id(11),fixture_id(2),'product',1),
(fixture_id(120),fixture_id(12),fixture_id(1),'admission',1),
(fixture_id(121),fixture_id(12),fixture_id(2),'product',1),
(fixture_id(130),fixture_id(13),fixture_id(4),'admission',1),
(fixture_id(131),fixture_id(13),fixture_id(2),'product',1),
(fixture_id(140),fixture_id(14),fixture_id(1),'admission',1),
(fixture_id(141),fixture_id(14),fixture_id(2),'admission',1),
(fixture_id(150),fixture_id(15),fixture_id(1),'admission',1),
(fixture_id(151),fixture_id(15),fixture_id(2),'product',2);
INSERT INTO cart_holds(cart_id,tier_id,line_item_id,qty) VALUES (fixture_id(10),fixture_id(2),fixture_id(101),1);
INSERT INTO ticket_holds VALUES (fixture_id(3)); -- standalone Bottle Fee unchanged
DO $$ DECLARE i integer;
BEGIN
 FOREACH i IN ARRAY ARRAY[11,12,13,14,15] LOOP
  BEGIN
   INSERT INTO cart_holds(cart_id,tier_id,line_item_id,qty)
     VALUES (fixture_id(i),fixture_id(2),fixture_id(i*10+1),CASE WHEN i=15 THEN 2 ELSE 1 END);
   RAISE EXCEPTION 'invalid cart % passed',i;
  EXCEPTION WHEN check_violation THEN NULL;
  END;
 END LOOP;
 BEGIN
  INSERT INTO ticket_holds VALUES (fixture_id(2));
  RAISE EXCEPTION 'standalone rail accepted linked product';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  UPDATE ticket_types SET online_sale_mode='with_admission' WHERE id=fixture_id(1);
  RAISE EXCEPTION 'admission mislabeled as with_admission';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;
SQL
printf 'PASS: signed-in linked product holds, protected catalog, separate legacy sale\n'
