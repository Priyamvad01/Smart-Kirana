import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";

import { loadUnreadNotificationCount } from "@/services/notificationsCenterService";
import type { UserRole } from "@/types";

export interface NotificationCenterContextValue {
  readonly unreadCount: number;
  readonly activeRole: UserRole | null;
  readonly activeStoreId: string | null;
  readonly isSyncingUnread: boolean;
  readonly setUnreadCountFromServer: (options: {
    readonly role: UserRole;
    readonly storeId: string;
    readonly unreadCount: number;
  }) => void;
  readonly refreshUnreadCount: (options?: {
    readonly role?: UserRole;
    readonly storeId?: string;
  }) => Promise<number | null>;
  readonly resetNotificationCount: () => void;
}

export const NotificationCenterContext =
  createContext<NotificationCenterContextValue | null>(null);

export interface NotificationCenterProviderProps {
  readonly children: React.ReactNode;
  readonly initialUnreadCount?: number;
}

export function NotificationCenterProvider({
  children,
  initialUnreadCount = 0,
}: NotificationCenterProviderProps): React.JSX.Element {
  const [unreadCount, setUnreadCount] = useState<number>(initialUnreadCount);
  const [activeRole, setActiveRole] = useState<UserRole | null>(null);
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);
  const [isSyncingUnread, setIsSyncingUnread] = useState<boolean>(false);

  const scopeRef = useRef<{ role: UserRole | null; storeId: string | null }>({
    role: null,
    storeId: null,
  });

  const setUnreadCountFromServer = useCallback(
    (options: {
      readonly role: UserRole;
      readonly storeId: string;
      readonly unreadCount: number;
    }): void => {
      const normalizedCount = Math.max(0, Math.floor(options.unreadCount));
      scopeRef.current = {
        role: options.role,
        storeId: options.storeId,
      };
      setActiveRole(options.role);
      setActiveStoreId(options.storeId);
      setUnreadCount(normalizedCount);
    },
    [],
  );

  const refreshUnreadCount = useCallback(
    async (options?: {
      readonly role?: UserRole;
      readonly storeId?: string;
    }): Promise<number | null> => {
      const targetRole = options?.role ?? scopeRef.current.role;
      const targetStoreId = options?.storeId ?? scopeRef.current.storeId;
      if (!targetRole || !targetStoreId) {
        return null;
      }

      scopeRef.current = { role: targetRole, storeId: targetStoreId };
      setActiveRole(targetRole);
      setActiveStoreId(targetStoreId);
      setIsSyncingUnread(true);
      try {
        const res = await loadUnreadNotificationCount({
          role: targetRole,
          expectedStoreId: targetStoreId,
        });
        if (res.status === "ready") {
          setUnreadCount(res.unreadCount);
          return res.unreadCount;
        }
        return null;
      } finally {
        setIsSyncingUnread(false);
      }
    },
    [],
  );

  const resetNotificationCount = useCallback((): void => {
    scopeRef.current = { role: null, storeId: null };
    setActiveRole(null);
    setActiveStoreId(null);
    setUnreadCount(0);
  }, []);

  const value = useMemo<NotificationCenterContextValue>(
    () => ({
      unreadCount,
      activeRole,
      activeStoreId,
      isSyncingUnread,
      setUnreadCountFromServer,
      refreshUnreadCount,
      resetNotificationCount,
    }),
    [
      unreadCount,
      activeRole,
      activeStoreId,
      isSyncingUnread,
      setUnreadCountFromServer,
      refreshUnreadCount,
      resetNotificationCount,
    ],
  );

  return (
    <NotificationCenterContext.Provider value={value}>
      {children}
    </NotificationCenterContext.Provider>
  );
}

export function useNotificationCenterOptional(): NotificationCenterContextValue | null {
  return useContext(NotificationCenterContext);
}
