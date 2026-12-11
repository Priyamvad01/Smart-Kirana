import React from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { FeedbackStateBox } from "@/components/FeedbackStateBox";
import { useTranslation } from "@/hooks";

export interface EmptyStateProps {
  readonly title: string;
  readonly description?: string;
  readonly badge?: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Reusable empty-list / no-data state built on FeedbackStateBox with localization defaults.
 */
export function EmptyState({
  title,
  description,
  badge,
  actionLabel,
  onAction,
  style,
  testID,
}: EmptyStateProps): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <FeedbackStateBox
      testID={testID}
      badge={badge ?? t("states.emptyBadge")}
      badgeTone="neutral"
      title={title}
      message={description}
      actionLabel={actionLabel}
      actionVariant="secondary"
      onAction={onAction}
      style={style}
    />
  );
}
