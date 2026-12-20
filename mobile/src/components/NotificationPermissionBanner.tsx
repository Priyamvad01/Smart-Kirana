import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { AppButton } from "@/components/AppButton";
import { AppCard } from "@/components/AppCard";
import { StatusBadge } from "@/components/StatusBadge";
import { useTranslation } from "@/hooks";
import {
  getAndroidNotificationPermissionStatus,
  loadStoredFcmSyncState,
  openAndroidNotificationSettings,
  syncFcmDeviceTokenForSession,
  type ExpoNotificationsAdapter,
  type SyncFcmSessionResult,
} from "@/services/fcmNotificationService";
import { theme } from "@/theme";
import type { UserRole } from "@/types";
import {
  shouldPromptForNotificationPermission,
  type NotificationPermissionUiState,
} from "@/utils";

export interface NotificationPermissionBannerProps {
  readonly role: UserRole;
  readonly userId: string;
  readonly storeId: string;
  readonly initialPermissionState?: NotificationPermissionUiState;
  readonly initialHasPromptedBefore?: boolean;
  readonly adapter?: ExpoNotificationsAdapter | null;
  readonly onSyncSession?: (options: {
    readonly userId: string;
    readonly storeId: string;
    readonly requestPermissionIfUndetermined: boolean;
  }) => Promise<SyncFcmSessionResult>;
  readonly onOpenSettings?: () => Promise<boolean>;
}

/**
 * Authenticated-only bilingual notification opt-in and Android settings guidance banner.
 * Never rendered on Launch or Auth screens, and never repeatedly prompts users who denied permission.
 */
export function NotificationPermissionBanner({
  role,
  userId,
  storeId,
  initialPermissionState,
  initialHasPromptedBefore = false,
  adapter,
  onSyncSession,
  onOpenSettings,
}: NotificationPermissionBannerProps): React.JSX.Element | null {
  const { t } = useTranslation();

  const [permissionState, setPermissionState] = useState<NotificationPermissionUiState>(
    initialPermissionState ?? "undetermined",
  );
  const [hasPromptedBefore, setHasPromptedBefore] = useState<boolean>(
    initialHasPromptedBefore,
  );
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [runtimeNote, setRuntimeNote] = useState<string | null>(null);

  useEffect(() => {
    if (initialPermissionState !== undefined) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const [status, stored] = await Promise.all([
        getAndroidNotificationPermissionStatus(adapter),
        loadStoredFcmSyncState(),
      ]);
      if (cancelled) {
        return;
      }
      setPermissionState(status);
      const prompted = stored?.hasPromptedPermission ?? false;
      setHasPromptedBefore(prompted);

      if (status === "granted") {
        const res = await (onSyncSession
          ? onSyncSession({
              userId,
              storeId,
              requestPermissionIfUndetermined: false,
            })
          : syncFcmDeviceTokenForSession({
              userId,
              storeId,
              requestPermissionIfUndetermined: false,
              adapter,
            }));
        if (!cancelled && res.status === "firebase_unconfigured") {
          setRuntimeNote(t("notifications.mockUnavailableNotice"));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adapter, initialPermissionState, onSyncSession, storeId, t, userId]);

  if (permissionState === "granted" && !runtimeNote) {
    return null;
  }

  const handleEnablePress = async (): Promise<void> => {
    if (isBusy) {
      return;
    }
    setIsBusy(true);
    try {
      const res = await (onSyncSession
        ? onSyncSession({
            userId,
            storeId,
            requestPermissionIfUndetermined: true,
          })
        : syncFcmDeviceTokenForSession({
            userId,
            storeId,
            requestPermissionIfUndetermined: true,
            adapter,
          }));
      setPermissionState(res.permissionState);
      setHasPromptedBefore(true);
      if (res.status === "firebase_unconfigured") {
        setRuntimeNote(t("notifications.mockUnavailableNotice"));
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleOpenSettingsPress = async (): Promise<void> => {
    await (onOpenSettings ? onOpenSettings() : openAndroidNotificationSettings());
  };

  const canPrompt = shouldPromptForNotificationPermission({
    uiState: permissionState,
    hasPromptedBefore,
    canAskAgain: permissionState !== "blocked_os",
  });

  if (permissionState === "granted" && runtimeNote) {
    return (
      <AppCard style={styles.card}>
        <View style={styles.headerRow}>
          <StatusBadge
            label={t("notifications.activeBadge")}
            tone="success"
            size="sm"
          />
          <StatusBadge
            label={t("notifications.permissionCardBadge")}
            tone="info"
            size="sm"
          />
        </View>
        <Text style={styles.subtitle}>{runtimeNote}</Text>
      </AppCard>
    );
  }

  const title =
    permissionState === "blocked_os"
      ? t("notifications.osDisabledTitle")
      : permissionState === "denied" || hasPromptedBefore
        ? t("notifications.deniedTitle")
        : role === "SHOPKEEPER"
          ? t("notifications.shopkeeperTitle")
          : t("notifications.customerTitle");

  const body =
    permissionState === "blocked_os"
      ? t("notifications.osDisabledGuidance")
      : permissionState === "denied" || hasPromptedBefore
        ? t("notifications.deniedGuidance")
        : role === "SHOPKEEPER"
          ? t("notifications.shopkeeperSubtitle")
          : t("notifications.customerSubtitle");

  return (
    <AppCard style={styles.card}>
      <View style={styles.headerRow}>
        <StatusBadge
          label={t("notifications.permissionCardBadge")}
          tone={permissionState === "undetermined" ? "info" : "warning"}
          size="sm"
        />
      </View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.subtitle}>{body}</Text>
      <View style={styles.actionRow}>
        {canPrompt ? (
          <AppButton
            label={t("notifications.enableButton")}
            variant="primary"
            loading={isBusy}
            disabled={isBusy}
            onPress={handleEnablePress}
          />
        ) : (
          <AppButton
            label={t("notifications.openSettingsButton")}
            variant="outline"
            onPress={handleOpenSettingsPress}
          />
        )}
      </View>
    </AppCard>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    marginBottom: theme.spacing.md,
  },
  headerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  title: {
    ...theme.typography.h3,
    color: theme.colors.text,
    marginBottom: theme.spacing.xxs,
  },
  subtitle: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
  },
  actionRow: {
    marginTop: theme.spacing.sm,
  },
});
