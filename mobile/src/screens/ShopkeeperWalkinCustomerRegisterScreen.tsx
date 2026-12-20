import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  AppTextInput,
  Divider,
  EmptyState,
  ErrorState,
  ScreenContainer,
  SectionHeading,
  StatusBadge,
} from "@/components";
import { useWalkinBillingOptional } from "@/contexts";
import { useTranslation } from "@/hooks";
import type { ShopkeeperStackScreenProps } from "@/navigation";
import {
  normalizeAndValidateIndianMobileInput,
  registerWalkinCustomerWithOtp,
  requestWalkinCustomerRegistrationOtp,
  validateWalkinOtpInput,
  validateWalkinPinInput,
  validateWalkinRegistrationName,
  type RegisterWalkinCustomerOptions,
  type RequestWalkinCustomerOtpOptions,
  type ShopkeeperRegisteredWalkinCustomer,
  type ShopkeeperWalkinCustomerOtpInfo,
  type WalkinCustomerRegistrationResult,
  type WalkinCustomerSelection,
  type WalkinOtpRequestResult,
  type WalkinRegistrationValidationField,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import type { SupportedLanguage } from "@/types";

export type ShopkeeperWalkinCustomerRegisterNavigator = Pick<
  ShopkeeperStackScreenProps<"ShopkeeperWalkinCustomerRegister">["navigation"],
  "navigate" | "goBack"
>;

export interface ShopkeeperWalkinCustomerRegisterScreenProps {
  readonly navigation: ShopkeeperWalkinCustomerRegisterNavigator;
  readonly route?: ShopkeeperStackScreenProps<"ShopkeeperWalkinCustomerRegister">["route"];
  readonly expectedStoreId?: string;
  readonly requestOtp?: (
    options: RequestWalkinCustomerOtpOptions,
  ) => Promise<WalkinOtpRequestResult>;
  readonly registerCustomer?: (
    options: RegisterWalkinCustomerOptions,
  ) => Promise<WalkinCustomerRegistrationResult>;
  readonly initialOtpState?: WalkinOtpRequestResult | null;
  readonly initialRegistrationState?: WalkinCustomerRegistrationResult | null;
  readonly onRegisteredAndSelected?: (selection: WalkinCustomerSelection) => void;
}

function initialMobilePrefill(raw: string | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  return /^[\d+\s\-()]{2,}$/.test(trimmed) ? trimmed : "";
}

export function ShopkeeperWalkinCustomerRegisterScreen({
  navigation,
  route,
  expectedStoreId,
  requestOtp,
  registerCustomer,
  initialOtpState = null,
  initialRegistrationState = null,
  onRegisteredAndSelected,
}: ShopkeeperWalkinCustomerRegisterScreenProps): React.JSX.Element {
  const { t, language } = useTranslation();
  const responsive = useResponsiveLayout();
  const walkinCtx = useWalkinBillingOptional();

  const scopedStoreId = expectedStoreId ?? route?.params?.expectedStoreId;

  const [fullName, setFullName] = useState<string>("");
  const [mobileNumber, setMobileNumber] = useState<string>(
    initialMobilePrefill(route?.params?.prefillMobile),
  );
  const [preferredLanguage, setPreferredLanguage] = useState<SupportedLanguage>(
    language === "hi" ? "hi" : "en",
  );
  const [otpCode, setOtpCode] = useState<string>("");
  const [pin, setPin] = useState<string>("");
  const [confirmPin, setConfirmPin] = useState<string>("");

  const [fieldError, setFieldError] = useState<{
    readonly field: WalkinRegistrationValidationField;
    readonly message: string;
  } | null>(null);
  const [otpState, setOtpState] = useState<WalkinOtpRequestResult | null>(initialOtpState);
  const [registrationState, setRegistrationState] =
    useState<WalkinCustomerRegistrationResult | null>(initialRegistrationState);
  const [isSendingOtp, setIsSendingOtp] = useState<boolean>(false);
  const [isSubmittingReg, setIsSubmittingReg] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(true);
  const inFlightOtpRef = useRef<boolean>(false);
  const inFlightRegRef = useRef<boolean>(false);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  const otpInfo: ShopkeeperWalkinCustomerOtpInfo | null =
    otpState?.status === "ready" ? otpState.otpInfo : null;
  const completedCustomer: ShopkeeperRegisteredWalkinCustomer | null =
    registrationState?.status === "ready" ? registrationState.customer : null;

  const isDuplicateCustomer =
    otpState?.status === "duplicate_customer" ||
    registrationState?.status === "duplicate_customer";
  const duplicateMessage =
    registrationState?.status === "duplicate_customer"
      ? registrationState.message
      : otpState?.status === "duplicate_customer"
        ? otpState.message
        : null;

  const handleSendOtp = async (): Promise<void> => {
    if (inFlightOtpRef.current || isSendingOtp || isSubmittingReg) {
      return;
    }
    const cleanedName = validateWalkinRegistrationName(fullName);
    if (!cleanedName) {
      setFieldError({
        field: "full_name",
        message: t("walkinBilling.register.invalidNameError"),
      });
      return;
    }
    const normalizedMobile = normalizeAndValidateIndianMobileInput(mobileNumber);
    if (!normalizedMobile) {
      setFieldError({
        field: "mobile_number",
        message: t("walkinBilling.register.invalidMobileError"),
      });
      return;
    }

    setFieldError(null);
    setRegistrationState(null);
    inFlightOtpRef.current = true;
    setIsSendingOtp(true);
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    try {
      const res = await (requestOtp ?? requestWalkinCustomerRegistrationOtp)({
        mobileNumber: normalizedMobile,
        storeId: scopedStoreId,
        expectedStoreId: scopedStoreId,
        signal: controller.signal,
      });
      if (!mountedRef.current || controller.signal.aborted) {
        return;
      }
      if (res.status === "invalid_input") {
        setFieldError({
          field: "mobile_number",
          message: t("walkinBilling.register.invalidMobileError"),
        });
        return;
      }
      setOtpState(res);
    } finally {
      inFlightOtpRef.current = false;
      if (mountedRef.current) {
        setIsSendingOtp(false);
      }
    }
  };

  const handleSubmitRegistration = async (): Promise<void> => {
    if (inFlightRegRef.current || isSubmittingReg || isSendingOtp) {
      return;
    }
    const cleanedName = validateWalkinRegistrationName(fullName);
    if (!cleanedName) {
      setFieldError({
        field: "full_name",
        message: t("walkinBilling.register.invalidNameError"),
      });
      return;
    }
    const normalizedMobile = normalizeAndValidateIndianMobileInput(mobileNumber);
    if (!normalizedMobile) {
      setFieldError({
        field: "mobile_number",
        message: t("walkinBilling.register.invalidMobileError"),
      });
      return;
    }
    const validOtp = validateWalkinOtpInput(otpCode);
    if (!validOtp) {
      setFieldError({
        field: "otp_code",
        message: t("walkinBilling.register.invalidOtpError"),
      });
      return;
    }
    const validPin = validateWalkinPinInput(pin);
    if (!validPin) {
      setFieldError({
        field: "pin",
        message: t("walkinBilling.register.invalidPinError"),
      });
      return;
    }
    if (confirmPin.trim() !== validPin) {
      setFieldError({
        field: "confirm_pin",
        message: t("walkinBilling.register.pinMismatchError"),
      });
      return;
    }

    setFieldError(null);
    inFlightRegRef.current = true;
    setIsSubmittingReg(true);
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    try {
      const res = await (registerCustomer ?? registerWalkinCustomerWithOtp)({
        fullName: cleanedName,
        mobileNumber: normalizedMobile,
        otpCode: validOtp,
        pin: validPin,
        confirmPin: confirmPin.trim(),
        preferredLanguage,
        storeId: scopedStoreId ?? otpInfo?.store_id,
        expectedStoreId: scopedStoreId,
        signal: controller.signal,
      });
      if (!mountedRef.current || controller.signal.aborted) {
        return;
      }
      if (res.status === "invalid_input") {
        setFieldError({ field: res.field, message: res.message });
        return;
      }
      setRegistrationState(res);
      if (res.status === "ready") {
        walkinCtx?.selectCustomer(res.selection, scopedStoreId);
        onRegisteredAndSelected?.(res.selection);
      }
    } finally {
      inFlightRegRef.current = false;
      if (mountedRef.current) {
        setIsSubmittingReg(false);
      }
    }
  };

  return (
    <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
      <View
        style={[
          styles.innerContainer,
          responsive.isTablet ? styles.innerContainerTablet : null,
        ]}
      >
        <AppCard elevated style={styles.cardFull}>
          <View style={styles.badgeRow}>
            <StatusBadge
              label={t("walkinBilling.register.headerBadge")}
              tone="info"
              size="sm"
            />
          </View>
          <Text style={styles.screenTitle}>{t("walkinBilling.register.title")}</Text>
          <Text style={styles.screenSubtitle}>{t("walkinBilling.register.subtitle")}</Text>

          <View style={styles.noticeBox}>
            <Text style={styles.noticeText}>
              {t("walkinBilling.register.noFinancialRecordsNotice")}
            </Text>
          </View>

          <View style={styles.buttonRow}>
            <AppButton
              label={t("walkinBilling.register.backToCustomerSearchButton")}
              variant="secondary"
              onPress={() => navigation.goBack()}
            />
          </View>
        </AppCard>

        {completedCustomer ? (
          <AppCard elevated style={styles.cardFull}>
            <View style={styles.badgeRow}>
              <StatusBadge
                label={t("walkinBilling.register.successBadge")}
                tone="success"
                size="sm"
              />
            </View>
            <SectionHeading title={t("walkinBilling.register.successTitle")} />
            <Divider spacing="sm" />
            <Text style={styles.stageDesc}>{t("walkinBilling.register.successDesc")}</Text>

            <View style={styles.summaryBlock}>
              <Text style={styles.selectedNameText}>{completedCustomer.customer_name}</Text>

              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("walkinBilling.entry.registeredMobileLabel")}
                </Text>
                <Text style={styles.fieldValue}>{completedCustomer.mobile_number}</Text>
              </View>

              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("walkinBilling.entry.maskedMobileLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {completedCustomer.mobile_number_masked}
                </Text>
              </View>

              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("walkinBilling.register.preferredLanguageValueLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {completedCustomer.preferred_language === "hi"
                    ? t("walkinBilling.register.languageHindiOption")
                    : t("walkinBilling.register.languageEnglishOption")}
                </Text>
              </View>
            </View>

            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>
                {t("walkinBilling.register.autoSelectedNotice")}
              </Text>
            </View>

            <View style={styles.buttonRow}>
              <AppButton
                label={t("walkinBilling.register.continueBillButton")}
                variant="primary"
                onPress={() => navigation.goBack()}
              />
            </View>
          </AppCard>
        ) : (
          <>
            {isDuplicateCustomer ? (
              <AppCard elevated style={styles.cardFull}>
                <EmptyState
                  badge={t("walkinBilling.register.duplicateBadge")}
                  title={t("walkinBilling.register.duplicateTitle")}
                  description={
                    duplicateMessage
                      ? `${duplicateMessage} ${t("walkinBilling.register.duplicateDesc")}`
                      : t("walkinBilling.register.duplicateDesc")
                  }
                  actionLabel={t("walkinBilling.register.backToCustomerSearchButton")}
                  onAction={() => navigation.goBack()}
                />
              </AppCard>
            ) : null}

            {(otpState?.status === "unauthenticated" ||
              registrationState?.status === "unauthenticated") ? (
              <AppCard style={styles.cardFull}>
                <EmptyState
                  badge={t("walkinBilling.entry.signInRequiredBadge")}
                  title={t("walkinBilling.entry.signInRequiredTitle")}
                  description={t("walkinBilling.entry.signInRequiredDesc")}
                />
              </AppCard>
            ) : null}

            {(otpState?.status === "unavailable" ||
              registrationState?.status === "unavailable" ||
              registrationState?.status === "otp_failed") ? (
              <AppCard style={styles.cardFull}>
                <ErrorState
                  title={t("walkinBilling.register.errorTitle")}
                  message={
                    registrationState?.status === "otp_failed"
                      ? registrationState.attemptsRemaining !== null
                        ? `${registrationState.message} ${t(
                            "walkinBilling.register.otpAttemptsRemainingNote",
                            { count: String(registrationState.attemptsRemaining) },
                          )}`
                        : registrationState.message
                      : registrationState?.status === "unavailable"
                        ? registrationState.message
                        : otpState?.status === "unavailable"
                          ? otpState.message
                          : t("walkinBilling.register.errorTitle")
                  }
                />
              </AppCard>
            ) : null}

            <AppCard elevated style={styles.cardFull}>
              <SectionHeading
                title={t("walkinBilling.register.customerDetailsSectionTitle")}
              />
              <Divider spacing="sm" />

              <View style={styles.formStack}>
                <AppTextInput
                  label={t("walkinBilling.register.fullNameLabel")}
                  required
                  value={fullName}
                  placeholder={t("walkinBilling.register.fullNamePlaceholder")}
                  errorText={
                    fieldError?.field === "full_name" ? fieldError.message : undefined
                  }
                  onChangeText={(text) => {
                    setFullName(text);
                    if (fieldError?.field === "full_name") setFieldError(null);
                  }}
                />

                <AppTextInput
                  label={t("walkinBilling.register.mobileLabel")}
                  required
                  value={mobileNumber}
                  placeholder={t("walkinBilling.register.mobilePlaceholder")}
                  keyboardType="phone-pad"
                  errorText={
                    fieldError?.field === "mobile_number" ? fieldError.message : undefined
                  }
                  onChangeText={(text) => {
                    setMobileNumber(text);
                    if (fieldError?.field === "mobile_number") setFieldError(null);
                  }}
                />

                <Text style={styles.fieldGroupLabel}>
                  {t("walkinBilling.register.preferredLanguageLabel")}
                </Text>
                <View style={styles.langRow}>
                  <View style={styles.langSlot}>
                    <AppButton
                      label={t("walkinBilling.register.languageEnglishOption")}
                      variant={preferredLanguage === "en" ? "primary" : "outline"}
                      onPress={() => setPreferredLanguage("en")}
                    />
                  </View>
                  <View style={styles.langSlot}>
                    <AppButton
                      label={t("walkinBilling.register.languageHindiOption")}
                      variant={preferredLanguage === "hi" ? "primary" : "outline"}
                      onPress={() => setPreferredLanguage("hi")}
                    />
                  </View>
                </View>

                <AppButton
                  label={
                    otpInfo
                      ? t("walkinBilling.register.resendOtpButton")
                      : t("walkinBilling.register.sendOtpButton")
                  }
                  variant={otpInfo ? "outline" : "primary"}
                  loading={isSendingOtp}
                  disabled={isSendingOtp || isSubmittingReg}
                  onPress={() => void handleSendOtp()}
                />
              </View>
            </AppCard>

            {otpInfo ? (
              <AppCard elevated style={styles.cardFull}>
                <SectionHeading
                  title={t("walkinBilling.register.otpVerificationSectionTitle")}
                />
                <Divider spacing="sm" />

                <View style={styles.infoBanner}>
                  <Text style={styles.infoBannerText}>
                    {t("walkinBilling.register.otpSentSummary", {
                      channel: otpInfo.delivery_channel,
                      status: otpInfo.delivery_status,
                      maskedMobile: otpInfo.mobile_number_masked,
                      minutes: String(Math.max(1, Math.round(otpInfo.expires_in_seconds / 60))),
                    })}
                  </Text>
                  {otpInfo.dev_mock_otp ? (
                    <Text style={styles.mockOtpText}>
                      {t("walkinBilling.register.devMockOtpNotice", {
                        otp: otpInfo.dev_mock_otp,
                      })}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.formStack}>
                  <AppTextInput
                    label={t("walkinBilling.register.otpCodeLabel")}
                    required
                    value={otpCode}
                    placeholder={t("walkinBilling.register.otpCodePlaceholder")}
                    keyboardType="number-pad"
                    maxLength={6}
                    errorText={
                      fieldError?.field === "otp_code" ? fieldError.message : undefined
                    }
                    onChangeText={(text) => {
                      setOtpCode(text);
                      if (fieldError?.field === "otp_code") setFieldError(null);
                    }}
                  />

                  <AppTextInput
                    label={t("walkinBilling.register.pinLabel")}
                    required
                    value={pin}
                    placeholder={t("walkinBilling.register.pinPlaceholder")}
                    keyboardType="number-pad"
                    secureTextEntry
                    maxLength={6}
                    errorText={fieldError?.field === "pin" ? fieldError.message : undefined}
                    onChangeText={(text) => {
                      setPin(text);
                      if (fieldError?.field === "pin") setFieldError(null);
                    }}
                  />

                  <AppTextInput
                    label={t("walkinBilling.register.confirmPinLabel")}
                    required
                    value={confirmPin}
                    placeholder={t("walkinBilling.register.confirmPinPlaceholder")}
                    keyboardType="number-pad"
                    secureTextEntry
                    maxLength={6}
                    errorText={
                      fieldError?.field === "confirm_pin" ? fieldError.message : undefined
                    }
                    onChangeText={(text) => {
                      setConfirmPin(text);
                      if (fieldError?.field === "confirm_pin") setFieldError(null);
                    }}
                  />

                  <AppButton
                    label={t("walkinBilling.register.submitRegistrationButton")}
                    variant="primary"
                    loading={isSubmittingReg}
                    disabled={isSubmittingReg || isSendingOtp}
                    onPress={() => void handleSubmitRegistration()}
                  />
                </View>
              </AppCard>
            ) : null}
          </>
        )}
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingTop: theme.spacing.md,
    paddingBottom: theme.spacing.xl,
  },
  innerContainer: {
    width: "100%",
    gap: theme.spacing.md,
  },
  innerContainerTablet: {
    gap: theme.spacing.lg,
  },
  cardFull: {
    width: "100%",
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  screenTitle: {
    ...theme.typography.h1,
    color: theme.colors.text,
    marginBottom: theme.spacing.xs,
  },
  screenSubtitle: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
  },
  noticeBox: {
    marginTop: theme.spacing.md,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.successBackground,
  },
  noticeText: {
    ...theme.typography.caption,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  buttonRow: {
    marginTop: theme.spacing.md,
  },
  formStack: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.md,
  },
  fieldGroupLabel: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
    fontWeight: "600",
  },
  langRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
  },
  langSlot: {
    flex: 1,
    minWidth: 130,
  },
  infoBanner: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.infoBackground,
    marginBottom: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  infoBannerText: {
    ...theme.typography.caption,
    color: theme.colors.infoText,
    fontWeight: "600",
  },
  mockOtpText: {
    ...theme.typography.caption,
    color: theme.colors.text,
    fontWeight: "700",
  },
  summaryBlock: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  selectedNameText: {
    ...theme.typography.h2,
    color: theme.colors.text,
  },
  pairRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xxs,
  },
  fieldLabel: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
  },
  fieldValue: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
    fontWeight: "600",
  },
  stageDesc: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
  },
});
