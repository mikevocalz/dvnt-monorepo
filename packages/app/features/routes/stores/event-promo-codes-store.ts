import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export interface PromoCode {
  id: string;
  code: string;
  discount_type: "percent" | "fixed_cents";
  discount_value: number;
  max_uses: number | null;
  uses_count: number;
  valid_from: string | null;
  valid_until: string | null;
  ticket_type_id: string | null;
  created_at: string;
}

/** Promo code list and create form on `events/[id]/promo-codes`. */
export interface EventPromoCodesState {
  promoCodes: PromoCode[];
  isLoading: boolean;
  loadedFor: string;
  loadError: boolean;
  isRefreshing: boolean;
  showCreateForm: boolean;
  newCode: string;
  discountType: "percent" | "fixed_cents";
  discountValue: string;
  maxUses: string;
  isCreating: boolean;
  setPromoCodes: Setter<PromoCode[]>;
  setIsLoading: Setter<boolean>;
  setLoadedFor: Setter<string>;
  setLoadError: Setter<boolean>;
  setIsRefreshing: Setter<boolean>;
  setShowCreateForm: Setter<boolean>;
  setNewCode: Setter<string>;
  setDiscountType: Setter<"percent" | "fixed_cents">;
  setDiscountValue: Setter<string>;
  setMaxUses: Setter<string>;
  setIsCreating: Setter<boolean>;
}

export const eventPromoCodesStore = createScopedStore<EventPromoCodesState>(
  (set) => ({
    promoCodes: [],
    isLoading: true,
    loadedFor: "",
    loadError: false,
    isRefreshing: false,
    showCreateForm: false,
    newCode: "",
    discountType: "percent",
    discountValue: "",
    maxUses: "",
    isCreating: false,
    setPromoCodes: fieldSetter(set, "promoCodes"),
    setIsLoading: fieldSetter(set, "isLoading"),
    setLoadedFor: fieldSetter(set, "loadedFor"),
    setLoadError: fieldSetter(set, "loadError"),
    setIsRefreshing: fieldSetter(set, "isRefreshing"),
    setShowCreateForm: fieldSetter(set, "showCreateForm"),
    setNewCode: fieldSetter(set, "newCode"),
    setDiscountType: fieldSetter(set, "discountType"),
    setDiscountValue: fieldSetter(set, "discountValue"),
    setMaxUses: fieldSetter(set, "maxUses"),
    setIsCreating: fieldSetter(set, "isCreating"),
  }),
  "eventPromoCodesStore",
);
