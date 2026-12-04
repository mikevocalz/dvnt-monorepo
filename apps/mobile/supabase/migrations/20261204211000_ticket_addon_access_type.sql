BEGIN;

-- Widen the catalog category without rewriting any existing item or issued QR.
-- Access add-ons use existing add-on inventory, issuance, and redemption.
ALTER TABLE public.ticket_addons
  DROP CONSTRAINT ticket_addons_addon_type_check,
  ADD CONSTRAINT ticket_addons_addon_type_check
    CHECK (addon_type IN ('merch','coat_check','drink_package','parking','skip_line','meet_greet','donation','access'));

COMMIT;
