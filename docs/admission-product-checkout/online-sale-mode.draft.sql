-- Inactive until coordinated deploy and a separately checked organizer change.
-- Existing rows retain standalone behavior. Keep the frozen safe projection.
BEGIN;
ALTER TABLE public.ticket_types ADD COLUMN online_sale_mode text NOT NULL DEFAULT 'standalone'
  CHECK (online_sale_mode IN ('standalone','with_admission')
    AND (online_sale_mode <> 'with_admission' OR (category IS NOT DISTINCT FROM 'product' AND coalesce(price_cents,0)>0)));
DO $$
DECLARE prior_view text;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='ticket_types_public' AND column_name='unlock_code')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='ticket_types_public' AND column_name='id') THEN
    RAISE EXCEPTION 'Expected safe buyer catalog';
  END IF;
  -- Keep the deployed projection, predicates and view options. In particular,
  -- don't replace production RLS semantics with the staging fixture predicate.
  SELECT rtrim(pg_get_viewdef('public.ticket_types_public'::regclass, true), E';\n\r\t ')
    INTO prior_view;
  EXECUTE format('CREATE OR REPLACE VIEW public.ticket_types_public AS
    SELECT catalog.*, modes.online_sale_mode
      FROM (%s) AS catalog
      JOIN public.ticket_types AS modes ON modes.id=catalog.id', prior_view);
END $$;

CREATE FUNCTION public.guard_linked_admission_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_user text;
  v_event integer;
  v_admissions integer;
  v_products integer;
  v_mode text;
  v_event_cart public.carts.event_id%type;
BEGIN
  IF NEW.tier_id IS NULL OR NEW.released THEN RETURN NEW; END IF;
  SELECT online_sale_mode,event_id INTO v_mode,v_event FROM public.ticket_types WHERE id=NEW.tier_id;
  IF v_mode <> 'with_admission' OR v_mode IS NULL THEN RETURN NEW; END IF;
  SELECT user_id::text,event_id INTO v_user,v_event_cart FROM public.carts WHERE id=NEW.cart_id FOR UPDATE;
  IF coalesce(btrim(v_user),'')='' OR v_event_cart IS DISTINCT FROM v_event THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='linked_product_requires_admission';
  END IF;
  SELECT coalesce(sum(l.quantity) FILTER (WHERE l.category='admission' AND t.category='admission'),0),
         coalesce(sum(l.quantity) FILTER (WHERE t.online_sale_mode='with_admission'),0)
    INTO v_admissions,v_products
  FROM public.cart_line_items l JOIN public.ticket_types t ON t.id=l.tier_id AND t.event_id=v_event
  WHERE l.cart_id=NEW.cart_id;
  IF v_products <= 0 OR v_products > v_admissions OR NOT EXISTS (
    SELECT 1 FROM public.cart_line_items l WHERE l.id=NEW.line_item_id
      AND l.cart_id=NEW.cart_id AND l.tier_id=NEW.tier_id AND l.category='product'
      AND l.quantity=NEW.qty
  ) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='linked_product_requires_admission';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_linked_admission_hold() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_linked_admission_hold BEFORE INSERT ON public.cart_holds
  FOR EACH ROW EXECUTE FUNCTION public.guard_linked_admission_hold();

CREATE FUNCTION public.guard_linked_legacy_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ticket_types t
      WHERE t.id=NEW.ticket_type_id AND t.online_sale_mode='with_admission') THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='linked_product_requires_admission';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_linked_legacy_hold() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_linked_legacy_hold BEFORE INSERT ON public.ticket_holds
  FOR EACH ROW EXECUTE FUNCTION public.guard_linked_legacy_hold();
COMMIT;
