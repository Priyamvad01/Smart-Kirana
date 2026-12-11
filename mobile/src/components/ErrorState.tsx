import React from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { FeedbackStateBox } from "@/components/FeedbackStateBox";
import { useTranslation } from "@/hooks";

export interface ErrorStateProps {
  readonly title?: string;
  readonly message: string;
  readonly badge?: string;
  readonly retryLabel?: string;
  readonly onRetry?: () => void;
  readonly retrying?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Reusable error state with localized defaults and optional retry callback built on FeedbackStateBox.
 */
export function ErrorState({
  title,
  message,
  badge,
  retryLabel,
  onRetry,
  retrying = false,
  style,
  testID,
}: ErrorStateProps): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <FeedbackStateBox
      testID={testID}
      badge={badge ?? t("states.errorBadge")}
      badgeTone="error"
      title={title ?? t("states.errorTitle")}
      message={message}
      actionLabel={onRetry ? (retryLabel ?? t("states.errorRetry")) : undefined}
      actionVariant="primary"
      onAction={onRetry}
      actionLoading={retrying}
      style={style}
    />
  );
}
