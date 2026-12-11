import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  createAsyncStorageSavedListsRepository,
  type SavedListsRepository,
} from "@/services";
import {
  addCatalogProductToShoppingList,
  addCustomProductRequestToShoppingList,
  countDistinctShoppingListItems,
  createSavedShoppingListSnapshot,
  findCatalogItemInShoppingList,
  getSavedListsForScope,
  getShoppingListItemsForStore,
  mergeSavedListIntoShoppingList,
  removeShoppingListItem,
  updateShoppingListItemQuantity,
  type AddCatalogProductInput,
  type AddCustomProductRequestInput,
  type AddCustomRequestResult,
  type AddShoppingListItemResult,
  type RemoveShoppingListItemInput,
  type RemoveShoppingListItemResult,
  type SaveShoppingListInput,
  type SaveShoppingListResult,
  type SavedShoppingList,
  type ShoppingListCatalogItem,
  type ShoppingListItem,
  type UpdateShoppingListItemInput,
  type UpdateShoppingListItemResult,
  type UseSavedListInput,
  type UseSavedListResult,
} from "@/utils";

export interface ShoppingListContextValue {
  readonly items: ReadonlyArray<ShoppingListItem>;
  readonly itemCount: number;
  readonly savedLists: ReadonlyArray<SavedShoppingList>;
  readonly isSavedListsLoaded: boolean;
  readonly removedRevisionByProduct: Readonly<Record<string, number>>;
  readonly addCatalogProduct: (input: AddCatalogProductInput) => AddShoppingListItemResult;
  readonly addCustomRequest: (input: AddCustomProductRequestInput) => AddCustomRequestResult;
  readonly updateItemQuantity: (input: UpdateShoppingListItemInput) => UpdateShoppingListItemResult;
  readonly removeItem: (input: RemoveShoppingListItemInput) => RemoveShoppingListItemResult;
  readonly saveCurrentShoppingList: (input?: SaveShoppingListInput) => SaveShoppingListResult;
  readonly useSavedList: (input: UseSavedListInput) => UseSavedListResult;
  readonly getCatalogItem: (productId: string, storeId?: string) => ShoppingListCatalogItem | undefined;
  readonly getStoreItems: (
    storeId?: string,
    customerId?: string | null,
  ) => ReadonlyArray<ShoppingListItem>;
  readonly getStoreItemCount: (storeId?: string, customerId?: string | null) => number;
  readonly getSavedLists: (
    storeId?: string | null,
    customerId?: string | null,
  ) => ReadonlyArray<SavedShoppingList>;
  readonly getSavedListCount: (
    storeId?: string | null,
    customerId?: string | null,
  ) => number;
}

const DEFAULT_CONTEXT_VALUE: ShoppingListContextValue = {
  items: [],
  itemCount: 0,
  savedLists: [],
  isSavedListsLoaded: false,
  removedRevisionByProduct: {},
  addCatalogProduct: (input) => addCatalogProductToShoppingList([], input),
  addCustomRequest: (input) => addCustomProductRequestToShoppingList([], input),
  updateItemQuantity: (input) => updateShoppingListItemQuantity([], input),
  removeItem: (input) => removeShoppingListItem([], input),
  saveCurrentShoppingList: (input) => createSavedShoppingListSnapshot([], [], input),
  useSavedList: (input) => mergeSavedListIntoShoppingList([], [], input),
  getCatalogItem: () => undefined,
  getStoreItems: () => [],
  getStoreItemCount: () => 0,
  getSavedLists: () => [],
  getSavedListCount: () => 0,
};

export const ShoppingListContext = createContext<ShoppingListContextValue>(DEFAULT_CONTEXT_VALUE);

export interface ShoppingListProviderProps {
  readonly children: React.ReactNode;
  readonly initialItems?: ReadonlyArray<ShoppingListItem>;
  readonly initialSavedLists?: ReadonlyArray<SavedShoppingList>;
  readonly savedListsRepository?: SavedListsRepository;
}

/**
 * Shared in-memory shopping list + persisted saved-lists provider across Catalog,
 * Active Shopping List, Customer Dashboard, and Saved Lists screens (Phases 32–36).
 */
export function ShoppingListProvider({
  children,
  initialItems = [],
  initialSavedLists,
  savedListsRepository,
}: ShoppingListProviderProps): React.JSX.Element {
  const repository = useMemo(
    () => savedListsRepository ?? createAsyncStorageSavedListsRepository(),
    [savedListsRepository],
  );
  const [items, setItems] = useState<ReadonlyArray<ShoppingListItem>>(initialItems);
  const [savedLists, setSavedLists] = useState<ReadonlyArray<SavedShoppingList>>(
    initialSavedLists ?? [],
  );
  const [isSavedListsLoaded, setIsSavedListsLoaded] = useState<boolean>(
    initialSavedLists !== undefined,
  );
  const [removedRevisionByProduct, setRemovedRevisionByProduct] = useState<
    Readonly<Record<string, number>>
  >({});

  const itemsRef = useRef<ReadonlyArray<ShoppingListItem>>(initialItems);
  itemsRef.current = items;

  const savedListsRef = useRef<ReadonlyArray<SavedShoppingList>>(initialSavedLists ?? []);
  savedListsRef.current = savedLists;

  useEffect(() => {
    if (initialSavedLists !== undefined) {
      return;
    }
    let cancelled = false;
    void repository
      .loadAll()
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        const currentIds = new Set(savedListsRef.current.map((entry) => entry.id));
        const merged = [
          ...savedListsRef.current,
          ...loaded.filter((entry) => !currentIds.has(entry.id)),
        ];
        savedListsRef.current = merged;
        setSavedLists(merged);
        setIsSavedListsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          setIsSavedListsLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [initialSavedLists, repository]);

  const addCatalogProduct = useCallback(
    (input: AddCatalogProductInput): AddShoppingListItemResult => {
      const result = addCatalogProductToShoppingList(itemsRef.current, input);
      if (result.ok) {
        itemsRef.current = result.items;
        setItems(result.items);
      }
      return result;
    },
    [],
  );

  const addCustomRequest = useCallback(
    (input: AddCustomProductRequestInput): AddCustomRequestResult => {
      const result = addCustomProductRequestToShoppingList(itemsRef.current, input);
      if (result.ok) {
        itemsRef.current = result.items;
        setItems(result.items);
      }
      return result;
    },
    [],
  );

  const updateItemQuantity = useCallback(
    (input: UpdateShoppingListItemInput): UpdateShoppingListItemResult => {
      const result = updateShoppingListItemQuantity(itemsRef.current, input);
      if (result.ok) {
        itemsRef.current = result.items;
        setItems(result.items);
      }
      return result;
    },
    [],
  );

  const removeItem = useCallback(
    (input: RemoveShoppingListItemInput): RemoveShoppingListItemResult => {
      const result = removeShoppingListItem(itemsRef.current, input);
      if (result.ok) {
        itemsRef.current = result.items;
        setItems(result.items);
        if (result.removedItem.itemType === "CATALOG") {
          const removedProductId = result.removedItem.productId;
          setRemovedRevisionByProduct((prev) => ({
            ...prev,
            [removedProductId]: (prev[removedProductId] ?? 0) + 1,
          }));
        }
      }
      return result;
    },
    [],
  );

  const saveCurrentShoppingList = useCallback(
    (input: SaveShoppingListInput = {}): SaveShoppingListResult => {
      const result = createSavedShoppingListSnapshot(
        itemsRef.current,
        savedListsRef.current,
        input,
      );
      if (result.ok) {
        savedListsRef.current = result.savedLists;
        setSavedLists(result.savedLists);
        void repository.saveAll(result.savedLists).catch(() => false);
      }
      return result;
    },
    [repository],
  );

  const useSavedList = useCallback(
    (input: UseSavedListInput): UseSavedListResult => {
      const result = mergeSavedListIntoShoppingList(
        itemsRef.current,
        savedListsRef.current,
        input,
      );
      if (result.ok) {
        itemsRef.current = result.items;
        setItems(result.items);
      }
      return result;
    },
    [],
  );

  const getCatalogItem = useCallback(
    (productId: string, storeId?: string) =>
      findCatalogItemInShoppingList(items, productId, storeId),
    [items],
  );

  const getStoreItems = useCallback(
    (storeId?: string, customerId?: string | null) =>
      getShoppingListItemsForStore(items, storeId, customerId),
    [items],
  );

  const getStoreItemCount = useCallback(
    (storeId?: string, customerId?: string | null) =>
      countDistinctShoppingListItems(items, storeId, customerId),
    [items],
  );

  const getSavedLists = useCallback(
    (storeId?: string | null, customerId?: string | null) =>
      getSavedListsForScope(savedLists, storeId, customerId),
    [savedLists],
  );

  const getSavedListCount = useCallback(
    (storeId?: string | null, customerId?: string | null) =>
      getSavedListsForScope(savedLists, storeId, customerId).length,
    [savedLists],
  );

  const contextValue = useMemo<ShoppingListContextValue>(
    () => ({
      items,
      itemCount: countDistinctShoppingListItems(items),
      savedLists,
      isSavedListsLoaded,
      removedRevisionByProduct,
      addCatalogProduct,
      addCustomRequest,
      updateItemQuantity,
      removeItem,
      saveCurrentShoppingList,
      useSavedList,
      getCatalogItem,
      getStoreItems,
      getStoreItemCount,
      getSavedLists,
      getSavedListCount,
    }),
    [
      items,
      savedLists,
      isSavedListsLoaded,
      removedRevisionByProduct,
      addCatalogProduct,
      addCustomRequest,
      updateItemQuantity,
      removeItem,
      saveCurrentShoppingList,
      useSavedList,
      getCatalogItem,
      getStoreItems,
      getStoreItemCount,
      getSavedLists,
      getSavedListCount,
    ],
  );

  return (
    <ShoppingListContext.Provider value={contextValue}>
      {children}
    </ShoppingListContext.Provider>
  );
}

/**
 * Access the current customer shopping list, custom requests, and saved shopping lists.
 */
export function useShoppingList(): ShoppingListContextValue {
  return useContext(ShoppingListContext);
}
