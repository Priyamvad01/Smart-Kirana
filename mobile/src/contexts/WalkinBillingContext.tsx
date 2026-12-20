import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";

import type { WalkinCustomerSelection } from "@/services";
import {
  addCatalogProductToWalkinBill,
  addCustomItemToWalkinBill,
  getWalkinBillItemsForStore,
  removeKeyFromRecord,
  removeWalkinBillItem,
  updateWalkinBillItemQuantity,
  type AddWalkinCatalogItemResult,
  type AddWalkinCatalogProductInput,
  type AddWalkinCustomItemInput,
  type AddWalkinCustomItemResult,
  type UpdateWalkinBillItemResult,
  type WalkinBillLineItem,
} from "@/utils";

export interface WalkinBillingContextValue {
  readonly selectedCustomer: WalkinCustomerSelection | null;
  readonly selectCustomer: (
    next: WalkinCustomerSelection,
    expectedStoreId?: string,
  ) => boolean;
  readonly clearSelectedCustomer: () => void;
  readonly billItems: ReadonlyArray<WalkinBillLineItem>;
  readonly getBillItemsForStore: (
    storeId?: string | null,
  ) => ReadonlyArray<WalkinBillLineItem>;
  readonly addCatalogItem: (
    input: AddWalkinCatalogProductInput,
  ) => AddWalkinCatalogItemResult;
  readonly addCustomItem: (
    input: AddWalkinCustomItemInput,
  ) => AddWalkinCustomItemResult;
  readonly updateBillItemQuantity: (input: {
    readonly key: string;
    readonly expectedStoreId?: string;
    readonly quantityText: string;
  }) => UpdateWalkinBillItemResult;
  readonly removeBillItem: (input: {
    readonly key: string;
    readonly expectedStoreId?: string;
  }) => void;
  readonly clearBillItems: (storeId?: string | null) => void;
  readonly lineAmountsByKey: Readonly<Record<string, string>>;
  readonly setBillItemLineAmount: (key: string, amountText: string) => void;
  readonly clearWalkinSession: (storeId?: string | null) => void;
}

export const WalkinBillingContext =
  createContext<WalkinBillingContextValue | null>(null);

export interface WalkinBillingProviderProps {
  readonly children: React.ReactNode;
  readonly initialSelection?: WalkinCustomerSelection | null;
  readonly initialBillItems?: ReadonlyArray<WalkinBillLineItem>;
}

export function WalkinBillingProvider({
  children,
  initialSelection = null,
  initialBillItems = [],
}: WalkinBillingProviderProps): React.JSX.Element {
  const [selectedCustomer, setSelectedCustomer] =
    useState<WalkinCustomerSelection | null>(initialSelection);
  const [billItems, setBillItems] =
    useState<ReadonlyArray<WalkinBillLineItem>>(initialBillItems);
  const [lineAmountsByKey, setLineAmountsByKey] =
    useState<Readonly<Record<string, string>>>({});
  const billItemsRef =
    useRef<ReadonlyArray<WalkinBillLineItem>>(initialBillItems);

  const selectCustomer = useCallback(
    (next: WalkinCustomerSelection, expectedStoreId?: string): boolean => {
      if (expectedStoreId && next.storeId !== expectedStoreId) {
        return false;
      }
      if (
        next.mode === "REGISTERED" &&
        (!next.customer.is_active || next.customer.store_id !== next.storeId)
      ) {
        return false;
      }
      setSelectedCustomer(next);
      return true;
    },
    [],
  );

  // Changing customer preserves billItems explicitly per Phase 59 requirements.
  const clearSelectedCustomer = useCallback((): void => {
    setSelectedCustomer(null);
  }, []);

  const getBillItemsForStore = useCallback(
    (storeId?: string | null): ReadonlyArray<WalkinBillLineItem> =>
      getWalkinBillItemsForStore(billItems, storeId),
    [billItems],
  );

  const addCatalogItem = useCallback(
    (input: AddWalkinCatalogProductInput): AddWalkinCatalogItemResult => {
      const result = addCatalogProductToWalkinBill(billItemsRef.current, input);
      if (result.ok) {
        billItemsRef.current = result.items;
        setBillItems(result.items);
      }
      return result;
    },
    [],
  );

  const addCustomItem = useCallback(
    (input: AddWalkinCustomItemInput): AddWalkinCustomItemResult => {
      const result = addCustomItemToWalkinBill(billItemsRef.current, input);
      if (result.ok) {
        billItemsRef.current = result.items;
        setBillItems(result.items);
      }
      return result;
    },
    [],
  );

  const updateBillItemQuantity = useCallback(
    (input: {
      readonly key: string;
      readonly expectedStoreId?: string;
      readonly quantityText: string;
    }): UpdateWalkinBillItemResult => {
      const result = updateWalkinBillItemQuantity(billItemsRef.current, input);
      if (result.ok) {
        billItemsRef.current = result.items;
        setBillItems(result.items);
      }
      return result;
    },
    [],
  );

  const removeBillItem = useCallback(
    (input: { readonly key: string; readonly expectedStoreId?: string }): void => {
      const next = removeWalkinBillItem(billItemsRef.current, input);
      billItemsRef.current = next;
      setBillItems(next);
      setLineAmountsByKey((prev) => removeKeyFromRecord(prev, input.key));
    },
    [],
  );

  const clearBillItems = useCallback((storeId?: string | null): void => {
    if (!storeId) {
      billItemsRef.current = [];
      setBillItems([]);
      setLineAmountsByKey({});
      return;
    }
    const normalizedStore = storeId.trim();
    const removedKeys = new Set(
      billItemsRef.current
        .filter((item) => item.storeId === normalizedStore)
        .map((item) => item.key),
    );
    const next = billItemsRef.current.filter(
      (item) => item.storeId !== normalizedStore,
    );
    billItemsRef.current = next;
    setBillItems(next);
    setLineAmountsByKey((prev) => {
      const updated = { ...prev };
      for (const k of removedKeys) {
        delete updated[k];
      }
      return updated;
    });
  }, []);

  const setBillItemLineAmount = useCallback(
    (key: string, amountText: string): void => {
      setLineAmountsByKey((prev) => ({
        ...prev,
        [key]: amountText,
      }));
    },
    [],
  );

  const clearWalkinSession = useCallback(
    (storeId?: string | null): void => {
      setSelectedCustomer(null);
      clearBillItems(storeId);
    },
    [clearBillItems],
  );

  const value = useMemo<WalkinBillingContextValue>(
    () => ({
      selectedCustomer,
      selectCustomer,
      clearSelectedCustomer,
      billItems,
      getBillItemsForStore,
      addCatalogItem,
      addCustomItem,
      updateBillItemQuantity,
      removeBillItem,
      clearBillItems,
      lineAmountsByKey,
      setBillItemLineAmount,
      clearWalkinSession,
    }),
    [
      selectedCustomer,
      selectCustomer,
      clearSelectedCustomer,
      billItems,
      getBillItemsForStore,
      addCatalogItem,
      addCustomItem,
      updateBillItemQuantity,
      removeBillItem,
      clearBillItems,
      lineAmountsByKey,
      setBillItemLineAmount,
      clearWalkinSession,
    ],
  );

  return (
    <WalkinBillingContext.Provider value={value}>
      {children}
    </WalkinBillingContext.Provider>
  );
}

export function useWalkinBillingOptional(): WalkinBillingContextValue | null {
  return useContext(WalkinBillingContext);
}
