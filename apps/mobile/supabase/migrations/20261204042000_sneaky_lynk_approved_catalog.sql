-- Synchronize the three approved active Sneaky Lynk catalog rows only.
-- Stripe / RevenueCat products, price pins and existing subscribers are untouched.
BEGIN;
DO $$
DECLARE n integer;
BEGIN
  PERFORM id FROM public.sneaky_subscription_plans
    WHERE id IN ('free','host_25','host_50') ORDER BY id FOR UPDATE;
  SELECT count(*) INTO n FROM public.sneaky_subscription_plans
    WHERE id IN ('free','host_25','host_50') AND active IS TRUE AND interval='month';
  IF n<>3 THEN
    RAISE EXCEPTION 'Expected exactly the three active monthly Sneaky Lynk plan rows';
  END IF;
  UPDATE public.sneaky_subscription_plans p
     SET price_cents=v.cents,max_participants=v.capacity
    FROM (VALUES ('free',0,5),('host_25',1500,25),('host_50',2500,50)) v(id,cents,capacity)
   WHERE p.id=v.id AND (p.price_cents,p.max_participants) IS DISTINCT FROM (v.cents,v.capacity);
END;
$$;
COMMIT;
