import { useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  CheckCircle2,
  Fingerprint,
  Gift,
  KeyRound,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  claimReceiptRewardCodePublic,
  issueOrLoadAnonymousWallet,
  isWebAuthnSupported,
  lookupPublicLoyaltyWallet,
  registerDeviceRewardsPasskey,
  resendPublicWhatsAppReceipt,
  restoreDeviceRewardsPasskey,
  sendRedeemOtpPublic,
  verifyRedeemOtpPublic,
  type LoyaltyScopeParams,
  type PublicWalletView,
} from "../lib/loyaltyApi";
import { formatINR } from "../lib/money";
import { useSessionStore } from "../stores/sessionStore";

function maskPhoneClient(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.length < 6) return raw;
  return `${digits.slice(0, 3)} ••••• ${digits.slice(-4)}`;
}

export interface CheckoutGuestLoyaltyCardProps {
  scope: LoyaltyScopeParams;
  loyaltyEnabled?: boolean;
  detailsMode?: string | null;
  customerName: string;
  customerPhone: string;
  serverGuestName?: string | null;
  serverMaskedPhone?: string | null;
  maxRedeemBillPaise?: number;
  pointsRedeemEnabled?: boolean;
  onCustomerDetailsChange: (next: {
    customerName?: string;
    customerPhone?: string;
  }) => void;
  onRedeemSelectionChange?: (selection: {
    walletId?: string;
    otpChallengeId?: string;
    discountPaise?: number;
    anonymousToken?: string;
  }) => void;
  externalError?: string | null;
}

export function CheckoutGuestLoyaltyCard({
  scope,
  loyaltyEnabled = true,
  detailsMode = "OPTIONAL_DETAILS",
  customerName,
  customerPhone,
  serverGuestName,
  serverMaskedPhone,
  maxRedeemBillPaise = 0,
  pointsRedeemEnabled = false,
  onCustomerDetailsChange,
  onRedeemSelectionChange,
  externalError,
}: CheckoutGuestLoyaltyCardProps) {
  const normalizedMode = (detailsMode || "OPTIONAL_DETAILS").toUpperCase();
  const isNoDetailsMode = normalizedMode === "NO_DETAILS_ANONYMOUS";
  const isRequiredMode = loyaltyEnabled && normalizedMode === "REQUIRED_DETAILS";

  const anonymousToken = useSessionStore((s) => s.anonymousLoyaltyToken);
  const passkeyCredId = useSessionStore((s) => s.loyaltyPasskeyCredentialId);
  const savedWalletId = useSessionStore((s) => s.loyaltyWalletId);
  const guestConfirmed = useSessionStore((s) => s.loyaltyGuestConfirmed);
  const confirmedPhone = useSessionStore((s) => s.loyaltyConfirmedPhone);
  const storedWalletSummary = useSessionStore((s) => s.loyaltyWalletSummary);
  const setLoyaltyDeviceSession = useSessionStore((s) => s.setLoyaltyDeviceSession);

  const [skippedDetails, setSkippedDetails] = useState(false);
  const [isEditingDetails, setIsEditingDetails] = useState(false);
  const [phoneConfirmed, setPhoneConfirmed] = useState(false);
  const [wallet, setWallet] = useState<PublicWalletView | null>(null);
  const [rewardKeyInput, setRewardKeyInput] = useState("");
  const [claimCodeInput, setClaimCodeInput] = useState("");
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpVerified, setOtpVerified] = useState(false);
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [redeemRupees, setRedeemRupees] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const autoLookedPhoneRef = useRef<string | null>(null);

  const resolvedWallet: PublicWalletView | null = useMemo(
    () =>
      wallet ??
      (storedWalletSummary &&
      !isNoDetailsMode &&
      (!customerPhone.trim() ||
        !confirmedPhone ||
        customerPhone.replace(/\D/g, "").slice(-10) ===
          confirmedPhone.replace(/\D/g, "").slice(-10))
        ? {
            walletId: storedWalletSummary.walletId,
            walletType: storedWalletSummary.walletType,
            customerName: storedWalletSummary.customerName ?? null,
            maskedPhone: storedWalletSummary.maskedPhone ?? null,
            publicRewardKey: storedWalletSummary.publicRewardKey ?? null,
            pointsBalance: storedWalletSummary.availablePoints,
            lockedPoints: 0,
            availablePoints: storedWalletSummary.availablePoints,
            availableValuePaise: storedWalletSummary.availableValuePaise,
          }
        : null),
    [confirmedPhone, customerPhone, isNoDetailsMode, storedWalletSummary, wallet],
  );

  useEffect(() => {
    if (!loyaltyEnabled || isNoDetailsMode || isEditingDetails) return;
    const trimmed = customerPhone.trim();
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length < 10 || resolvedWallet) return;
    const lookupKey = `${scope.chairCode ?? scope.tableCode ?? ""}:${digits}`;
    if (autoLookedPhoneRef.current === lookupKey) return;
    autoLookedPhoneRef.current = lookupKey;
    let cancelled = false;
    void lookupPublicLoyaltyWallet(scope, { phone: trimmed })
      .then((found) => {
        if (cancelled) return;
        setWallet(found);
        setPhoneConfirmed(true);
        setLoyaltyDeviceSession({
          walletId: found?.walletId ?? null,
          guestConfirmed: true,
          confirmedPhone: trimmed,
          walletSummary: found
            ? {
                walletId: found.walletId,
                walletType: found.walletType,
                customerName: found.customerName ?? null,
                maskedPhone: found.maskedPhone ?? null,
                publicRewardKey: found.publicRewardKey ?? null,
                availablePoints: found.availablePoints,
                availableValuePaise: found.availableValuePaise,
              }
            : null,
        });
        if (found?.walletId) {
          onRedeemSelectionChange?.({ walletId: found.walletId, discountPaise: 0 });
        }
      })
      .catch(() => {
        // Ignore silent auto-lookup error; manual Check remains available
      });
    return () => {
      cancelled = true;
    };
  }, [
    customerPhone,
    isEditingDetails,
    isNoDetailsMode,
    loyaltyEnabled,
    onRedeemSelectionChange,
    resolvedWallet,
    scope,
    setLoyaltyDeviceSession,
  ]);

  if (!loyaltyEnabled && isNoDetailsMode) {
    return null;
  }

  const handleLookupPhone = async () => {
    const cleanPhone = customerPhone.trim();
    if (!cleanPhone || busy) return;
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const found = await lookupPublicLoyaltyWallet(scope, { phone: cleanPhone });
      setWallet(found);
      setPhoneConfirmed(true);
      setIsEditingDetails(false);
      setLoyaltyDeviceSession({
        walletId: found?.walletId ?? null,
        guestConfirmed: true,
        confirmedPhone: cleanPhone,
        walletSummary: found
          ? {
              walletId: found.walletId,
              walletType: found.walletType,
              customerName: found.customerName ?? null,
              maskedPhone: found.maskedPhone ?? null,
              publicRewardKey: found.publicRewardKey ?? null,
              availablePoints: found.availablePoints,
              availableValuePaise: found.availableValuePaise,
            }
          : null,
      });
      onRedeemSelectionChange?.({
        walletId: found?.walletId,
        discountPaise: 0,
      });
      setStatusMsg(
        found
          ? `Found wallet: ${found.availablePoints} pts (${formatINR(found.availableValuePaise)})`
          : "New guest wallet will be created automatically on payment.",
      );
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : "Could not look up wallet.");
    } finally {
      setBusy(false);
    }
  };

  const handleRestorePasskey = async () => {
    if (busy) return;
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const restored = await restoreDeviceRewardsPasskey(scope, passkeyCredId);
      setWallet(restored.wallet);
      setLoyaltyDeviceSession({
        walletId: restored.wallet.walletId,
        anonymousToken: restored.anonymousToken,
      });
      onRedeemSelectionChange?.({
        walletId: restored.wallet.walletId,
        anonymousToken: restored.anonymousToken,
      });
      setStatusMsg(
        `Restored ${restored.wallet.availablePoints} pts (${restored.wallet.publicRewardKey ?? "OK"})`,
      );
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : "Unable to restore device passkey.");
    } finally {
      setBusy(false);
    }
  };

  const handleClaimOrLookupKey = async () => {
    const raw = (claimCodeInput || rewardKeyInput).trim().toUpperCase();
    if (!raw || busy) return;
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      if (raw.startsWith("URQR-RWD-")) {
        const found = await lookupPublicLoyaltyWallet(scope, { rewardKey: raw });
        if (!found) {
          setErrMsg("Reward Key not found for this hotel.");
        } else {
          setWallet(found);
          setLoyaltyDeviceSession({ walletId: found.walletId });
          onRedeemSelectionChange?.({ walletId: found.walletId });
          setStatusMsg(`Loaded ${found.availablePoints} pts (${formatINR(found.availableValuePaise)}).`);
        }
      } else {
        const res = await claimReceiptRewardCodePublic(scope, {
          claimCode: raw,
          walletId: wallet?.walletId ?? savedWalletId ?? undefined,
          phone: !isNoDetailsMode && customerPhone.trim() ? customerPhone.trim() : undefined,
          anonymousToken,
        });
        setWallet(res.wallet);
        if (res.anonymousToken) {
          setLoyaltyDeviceSession({
            walletId: res.wallet.walletId,
            anonymousToken: res.anonymousToken,
          });
        }
        onRedeemSelectionChange?.({
          walletId: res.wallet.walletId,
          anonymousToken: res.anonymousToken ?? anonymousToken ?? undefined,
        });
        setClaimCodeInput("");
        setStatusMsg(`Claimed +${res.creditedPoints} pts (${formatINR(res.creditedValuePaise)})!`);
      }
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : "Invalid or already used reward code.");
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async (channel: "WHATSAPP" | "SMS") => {
    if (!customerPhone.trim() || busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const challenge = await sendRedeemOtpPublic(scope, customerPhone.trim(), channel);
      setOtpChallengeId(challenge.challengeId);
      setOtpVerified(false);
      setDevOtpHint(challenge.devOtpCode ?? null);
      setStatusMsg(`OTP sent via ${channel} to ${challenge.maskedPhone}.`);
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : "Unable to send OTP.");
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpChallengeId || !otpCode.trim() || busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const res = await verifyRedeemOtpPublic(scope, {
        challengeId: otpChallengeId,
        phone: customerPhone.trim(),
        otpCode: otpCode.trim(),
      });
      setOtpVerified(res.verified);
      const paise = Math.min(
        maxRedeemBillPaise,
        Math.round((Number.parseFloat(redeemRupees || "0") || 0) * 100),
      );
      onRedeemSelectionChange?.({
        walletId: resolvedWallet?.walletId,
        otpChallengeId: res.challengeId,
        discountPaise: paise > 0 ? paise : resolvedWallet?.availableValuePaise ?? 0,
      });
      setStatusMsg("OTP verified — points ready to redeem!");
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : "Incorrect or expired OTP.");
    } finally {
      setBusy(false);
    }
  };

  const appliedRedeemPaise = Math.min(
    maxRedeemBillPaise,
    resolvedWallet?.availableValuePaise ?? maxRedeemBillPaise,
    Math.round((Number.parseFloat(redeemRupees || "0") || 0) * 100),
  );

  return (
    <section
      data-testid="customer-loyalty-guest-panel"
      aria-label="Guest details and loyalty rewards"
      className="flex flex-col gap-2.5 rounded-[16px] border border-[#E4D8C3] bg-[#FFFDF9] p-3.5 text-xs shadow-2xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-[#3B2A1E]">
          <Gift className="h-4 w-4 text-[#8B5E3C]" aria-hidden="true" />
          <span>
            {isNoDetailsMode
              ? "Anonymous Rewards Wallet"
              : isRequiredMode
                ? "Customer Profile & Rewards (Required)"
                : "WhatsApp Receipt & Rewards (Optional)"}
          </span>
        </div>
        {!isRequiredMode && !isNoDetailsMode ? (
          <button
            type="button"
            data-testid="loyalty-skip-btn"
            onClick={() => {
              const nextSkip = !skippedDetails;
              setSkippedDetails(nextSkip);
              if (nextSkip) {
                onCustomerDetailsChange({ customerName: "", customerPhone: "" });
                setPhoneConfirmed(false);
              }
            }}
            className="rounded-full border border-[#E4D8C3] bg-[#FAF3E6] px-2.5 py-0.5 text-[10.5px] font-bold text-[#5C3D26] cursor-pointer"
          >
            {skippedDetails ? "Enter Details" : "Skip"}
          </button>
        ) : null}
      </div>

      {!isNoDetailsMode && !skippedDetails ? (() => {
        const displayGuestName = (customerName || serverGuestName || "").trim();
        const trimmedPhone = customerPhone.trim();
        const hasServerGuest = Boolean(serverGuestName?.trim() && serverMaskedPhone?.trim());
        const showConnectedCard =
          !isEditingDetails &&
          displayGuestName.length >= 2 &&
          (trimmedPhone.length >= 7 || hasServerGuest) &&
          (phoneConfirmed ||
            guestConfirmed ||
            Boolean(resolvedWallet) ||
            hasServerGuest);
        const maskedDisplay = trimmedPhone
          ? maskPhoneClient(trimmedPhone)
          : (serverMaskedPhone ?? "");
        const balanceBadge = resolvedWallet
          ? `${resolvedWallet.availablePoints} pts (${formatINR(resolvedWallet.availableValuePaise)})`
          : "New Rewards Guest · Earns pts on Pay";

        if (showConnectedCard) {
          return (
            <div
              data-testid="connected-guest-loyalty-summary"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#CBE3D1] bg-[#EEF6EC]/75 px-3 py-2"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate font-bold text-[#2B1F17]">{displayGuestName}</span>
                  <span className="font-mono text-[11px] font-semibold text-[#2E7D32]">
                    {maskedDisplay}
                  </span>
                  <span className="rounded-full bg-[#2E7D32] px-1.5 py-0.5 text-[9.5px] font-bold text-white">
                    Saved ✓
                  </span>
                </div>
                <p className="m-0 text-[11px] font-semibold text-[#2E7D32]">{balanceBadge}</p>
              </div>
              <button
                type="button"
                data-testid="edit-phone-typo-btn"
                onClick={() => {
                  setIsEditingDetails(true);
                  setPhoneConfirmed(false);
                }}
                className="shrink-0 rounded-full border border-[#CBE3D1] bg-white px-2.5 py-1 text-[10.5px] font-bold text-[#5C3D26] cursor-pointer"
              >
                Edit
              </button>
            </div>
          );
        }

        return (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              data-testid="guest-name-input"
              maxLength={100}
              required={isRequiredMode}
              value={customerName}
              onChange={(e) => onCustomerDetailsChange({ customerName: e.target.value })}
              placeholder={isRequiredMode ? "Your Name *" : "Your Name (Optional)"}
              className="h-9 rounded-[10px] border border-[#E4D8C3] bg-white px-2.5 text-xs text-[#2B1F17] outline-none focus:border-[#8B5E3C]"
            />
            {phoneConfirmed && customerPhone.trim() ? (
              <div className="flex h-9 items-center justify-between gap-2 rounded-[10px] border border-[#CBE3D1] bg-[#EEF6EC] px-2.5">
                <span className="font-mono text-[11.5px] font-bold text-[#2E7D32]">
                  {maskPhoneClient(customerPhone)}
                </span>
                <button
                  type="button"
                  data-testid="edit-phone-typo-btn"
                  onClick={() => {
                    setIsEditingDetails(true);
                    setPhoneConfirmed(false);
                  }}
                  className="text-[11px] font-bold text-[#5C3D26] underline cursor-pointer"
                >
                  Edit
                </button>
              </div>
            ) : (
              <div className="flex gap-1.5">
                <input
                  type="tel"
                  data-testid="guest-phone-input"
                  maxLength={24}
                  required={isRequiredMode}
                  value={customerPhone}
                  onChange={(e) => onCustomerDetailsChange({ customerPhone: e.target.value })}
                  placeholder={isRequiredMode ? "+91 Mobile *" : "+91 Mobile for WhatsApp & Pts"}
                  className="h-9 min-w-0 flex-1 rounded-[10px] border border-[#E4D8C3] bg-white px-2.5 text-xs text-[#2B1F17] outline-none focus:border-[#8B5E3C]"
                />
                {loyaltyEnabled && customerPhone.trim() ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLookupPhone()}
                    className="h-9 shrink-0 rounded-[10px] bg-[#5C3D26] px-2.5 text-[11px] font-bold text-white cursor-pointer"
                  >
                    Check
                  </button>
                ) : null}
              </div>
            )}
          </div>
          <p className="m-0 text-[10.5px] text-[#7A6A5A]">
            {isRequiredMode
              ? "Hotel policy requires your Name & Mobile for bill & loyalty."
              : "Add WhatsApp mobile to get your digital GST bill & earn points — or skip to pay directly."}
          </p>
        </div>
        );
      })() : null}

      {isNoDetailsMode || skippedDetails ? (
        <div className="flex flex-col gap-2 rounded-[12px] border border-[#E4D8C3] bg-[#FAF3E6]/70 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#5C3D26]">
              No phone needed — claim old receipt code or restore via Device Passkey.
            </span>
            {isWebAuthnSupported() ? (
              <button
                type="button"
                data-testid="restore-passkey-btn"
                disabled={busy}
                onClick={() => void handleRestorePasskey()}
                className="inline-flex items-center gap-1 rounded-full border border-[#8B5E3C] bg-white px-2.5 py-1 text-[10.5px] font-bold text-[#5C3D26] cursor-pointer"
              >
                <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Restore Passkey</span>
              </button>
            ) : null}
          </div>
          <div className="flex gap-1.5">
            <input
              type="text"
              data-testid="claim-or-key-input"
              value={claimCodeInput || rewardKeyInput}
              onChange={(e) => {
                setClaimCodeInput(e.target.value);
                setRewardKeyInput(e.target.value);
              }}
              placeholder="Receipt code URQR-50-7X4K or Key URQR-RWD-..."
              className="h-8 min-w-0 flex-1 rounded-lg border border-[#E4D8C3] bg-white px-2 font-mono text-[11px] uppercase text-[#2B1F17]"
            />
            <button
              type="button"
              data-testid="claim-or-key-btn"
              disabled={busy || !(claimCodeInput || rewardKeyInput).trim()}
              onClick={() => void handleClaimOrLookupKey()}
              className="h-8 shrink-0 rounded-lg bg-[#5C3D26] px-2.5 text-[11px] font-bold text-white disabled:opacity-50 cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      ) : null}

      {/* Post-tax Point Redemption (with OTP on Phone Wallets) */}
      {pointsRedeemEnabled && resolvedWallet && resolvedWallet.availablePoints > 0 && maxRedeemBillPaise > 0 ? (
        <div className="flex flex-col gap-2 rounded-[12px] border border-[#CBE3D1] bg-[#EEF6EC]/70 p-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#2E7D32]">
            <span>
              Available: {resolvedWallet.availablePoints} pts ({formatINR(resolvedWallet.availableValuePaise)})
            </span>
            {appliedRedeemPaise > 0 ? <span>Applied: −{formatINR(appliedRedeemPaise)}</span> : null}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min="0"
              step="1"
              value={redeemRupees}
              onChange={(e) => {
                setRedeemRupees(e.target.value);
                const paise = Math.min(
                  maxRedeemBillPaise,
                  resolvedWallet.availableValuePaise,
                  Math.round((Number.parseFloat(e.target.value || "0") || 0) * 100),
                );
                if (resolvedWallet.walletType === "ANONYMOUS" || otpVerified) {
                  onRedeemSelectionChange?.({
                    walletId: resolvedWallet.walletId,
                    otpChallengeId: otpChallengeId ?? undefined,
                    discountPaise: paise,
                    anonymousToken: anonymousToken ?? undefined,
                  });
                }
              }}
              placeholder="₹ to redeem (post-tax)"
              className="h-8 min-w-0 flex-1 rounded-lg border border-[#CBE3D1] bg-white px-2 font-mono text-xs font-bold"
            />
            {resolvedWallet.walletType === "PHONE" && !otpVerified ? (
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSendOtp("WHATSAPP")}
                  className="h-8 rounded-lg bg-[#2E7D32] px-2 text-[10.5px] font-bold text-white cursor-pointer"
                >
                  WA OTP
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSendOtp("SMS")}
                  className="h-8 rounded-lg border border-[#2E7D32] bg-white px-2 text-[10.5px] font-bold text-[#2E7D32] cursor-pointer"
                >
                  SMS OTP
                </button>
              </div>
            ) : null}
          </div>

          {otpChallengeId && !otpVerified ? (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder={devOtpHint ? `OTP (${devOtpHint})` : "6-digit OTP"}
                className="h-8 flex-1 rounded-lg border border-[#CBE3D1] bg-white px-2 font-mono text-xs font-bold"
              />
              <button
                type="button"
                disabled={busy || otpCode.trim().length < 4}
                onClick={() => void handleVerifyOtp()}
                className="h-8 rounded-lg bg-[#5C3D26] px-2.5 text-[11px] font-bold text-white cursor-pointer"
              >
                Verify OTP
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {statusMsg ? (
        <p className="m-0 flex items-center gap-1 text-[11px] font-semibold text-[#2E7D32]">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{statusMsg}</span>
        </p>
      ) : null}
      {(errMsg || externalError) ? (
        <p role="alert" className="m-0 text-[11px] font-semibold text-[#B91C1C]">
          {errMsg || externalError}
        </p>
      ) : null}
    </section>
  );
}

export interface PostPaymentRewardsAndWhatsAppCardProps {
  scope: LoyaltyScopeParams;
  orderId: string;
  trackingToken: string;
  isPaid: boolean;
  loyaltyEnabled?: boolean;
  whatsappReceiptsEnabled?: boolean;
  detailsMode?: string | null;
  loyaltyClaimCode?: string | null;
  loyaltyClaimValuePaise?: number | null;
  loyaltyEarnedPoints?: number | null;
  loyaltyWalletBalance?: number | null;
  customerName?: string | null;
  whatsappStatus?: string | null;
  whatsappMaskedPhone?: string | null;
  onRefreshOrder?: () => void;
}

export function PostPaymentRewardsAndWhatsAppCard({
  scope,
  orderId,
  trackingToken,
  isPaid,
  loyaltyEnabled = true,
  whatsappReceiptsEnabled = true,
  detailsMode = "OPTIONAL_DETAILS",
  loyaltyClaimCode,
  loyaltyClaimValuePaise,
  loyaltyEarnedPoints,
  loyaltyWalletBalance,
  customerName,
  whatsappStatus,
  whatsappMaskedPhone,
  onRefreshOrder,
}: PostPaymentRewardsAndWhatsAppCardProps) {
  const anonymousToken = useSessionStore((s) => s.anonymousLoyaltyToken);
  const passkeyCredId = useSessionStore((s) => s.loyaltyPasskeyCredentialId);
  const savedWalletId = useSessionStore((s) => s.loyaltyWalletId);
  const setLoyaltyDeviceSession = useSessionStore((s) => s.setLoyaltyDeviceSession);

  const [rewardKey, setRewardKey] = useState<string | null>(null);
  const [passkeySaved, setPasskeySaved] = useState(Boolean(passkeyCredId));
  const [waPhoneInput, setWaPhoneInput] = useState("");
  const [waNotice, setWaNotice] = useState<string | null>(null);
  const [rewardMsg, setRewardMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!isPaid) return null;

  const isNoDetailsMode = (detailsMode || "").toUpperCase() === "NO_DETAILS_ANONYMOUS";
  const hasPhoneRewards = Boolean(
    whatsappMaskedPhone ||
      (loyaltyEarnedPoints != null && loyaltyEarnedPoints > 0) ||
      (loyaltyWalletBalance != null && !isNoDetailsMode),
  );

  const handleOneTapSavePasskey = async () => {
    if (busy) return;
    setBusy(true);
    setRewardMsg(null);
    try {
      let targetWalletId = savedWalletId;
      let targetAnonToken = anonymousToken;
      if (!targetWalletId) {
        const issued = await issueOrLoadAnonymousWallet(scope, targetAnonToken);
        targetWalletId = issued.wallet.walletId;
        targetAnonToken = issued.anonymousToken;
        setRewardKey(issued.wallet.publicRewardKey ?? null);
        setLoyaltyDeviceSession({
          walletId: targetWalletId,
          anonymousToken: targetAnonToken,
        });
      }
      if (loyaltyClaimCode && targetWalletId) {
        const claimed = await claimReceiptRewardCodePublic(scope, {
          claimCode: loyaltyClaimCode,
          walletId: targetWalletId,
          anonymousToken: targetAnonToken,
        });
        setRewardKey(claimed.wallet.publicRewardKey ?? rewardKey);
      }
      if (isWebAuthnSupported() && targetWalletId) {
        const reg = await registerDeviceRewardsPasskey(scope, targetWalletId);
        setLoyaltyDeviceSession({
          walletId: targetWalletId,
          anonymousToken: targetAnonToken,
          credentialId: reg.credentialId,
        });
        setRewardKey(reg.publicRewardKey ?? rewardKey);
        setPasskeySaved(true);
        setRewardMsg(
          `Saved to your phone Passkey & Key ${reg.publicRewardKey ?? ""}! Works even if browser cache is wiped.`,
        );
      } else {
        setPasskeySaved(true);
        setRewardMsg(
          `Rewards linked! Save your Reward Key ${rewardKey ?? ""} for future visits.`,
        );
      }
      onRefreshOrder?.();
    } catch (e) {
      setRewardMsg(e instanceof Error ? e.message : "Unable to save rewards passkey.");
    } finally {
      setBusy(false);
    }
  };

  const handleResendWhatsApp = async (overridePhone?: string) => {
    if (busy) return;
    setBusy(true);
    setWaNotice(null);
    try {
      const res = await resendPublicWhatsAppReceipt(orderId, trackingToken, {
        ...(overridePhone?.trim() ? { phone: overridePhone.trim() } : {}),
      });
      setWaPhoneInput("");
      setWaNotice(`WhatsApp receipt status: ${res.status} (${res.maskedPhone ?? ""})`);
      onRefreshOrder?.();
    } catch (e) {
      setWaNotice(e instanceof Error ? e.message : "Unable to send WhatsApp receipt.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      data-testid="post-payment-loyalty-whatsapp-card"
      className="flex flex-col gap-3 rounded-[14px] border border-[#E4D8C3] bg-[#FFFDF9] p-3.5 text-xs shadow-2xs"
    >
      {loyaltyEnabled ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-[#3B2A1E]">
              <Sparkles className="h-4 w-4 text-[#8B5E3C]" aria-hidden="true" />
              <span>Loyalty Rewards</span>
            </span>
            {passkeySaved ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF6EC] px-2 py-0.5 text-[10.5px] font-bold text-[#2E7D32]">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                Saved to Device
              </span>
            ) : null}
          </div>

          {loyaltyEarnedPoints != null || loyaltyWalletBalance != null ? (
            <div
              data-testid="loyalty-earned-balance-card"
              className="flex items-center justify-between gap-2 rounded-[12px] border border-[#CBE3D1] bg-[#EEF6EC] px-3 py-2 text-[#1E5631]"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-[11px] font-bold">
                  {customerName ? `${customerName} · ` : ""}
                  {loyaltyEarnedPoints != null && loyaltyEarnedPoints > 0
                    ? `+${loyaltyEarnedPoints} pts earned on this bill`
                    : "Loyalty Wallet Connected"}
                </span>
                {loyaltyWalletBalance != null ? (
                  <span className="block text-[10.5px] font-semibold text-[#2E7D32]">
                    Available Wallet Balance: {loyaltyWalletBalance} pts (₹{loyaltyWalletBalance.toFixed(0)} value)
                  </span>
                ) : null}
              </div>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2E7D32]" aria-hidden="true" />
            </div>
          ) : null}

          {loyaltyClaimCode ? (
            <div
              data-testid="receipt-claim-code-card"
              className="flex items-center justify-between gap-3 rounded-[12px] border border-dashed border-[#8B5E3C]/50 bg-[#FAF3E6] p-2.5"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#7A6A5A]">
                  1-Time Receipt Reward Code
                </span>
                <span className="block font-mono text-[13px] font-extrabold text-[#3B2A1E]">
                  {loyaltyClaimCode}
                </span>
                {loyaltyClaimValuePaise ? (
                  <span className="block text-[11px] font-semibold text-[#2E7D32]">
                    Valid {formatINR(loyaltyClaimValuePaise)} off next visit
                  </span>
                ) : null}
              </div>
              <div className="shrink-0 rounded-lg border border-[#E4D8C3] bg-white p-1.5">
                <QRCodeSVG value={loyaltyClaimCode} size={56} level="M" />
              </div>
            </div>
          ) : null}

          {(!passkeySaved || isNoDetailsMode) && !hasPhoneRewards ? (
            <button
              type="button"
              data-testid="one-tap-save-rewards-btn"
              disabled={busy}
              onClick={() => void handleOneTapSavePasskey()}
              className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#5C3D26] px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#49301D] disabled:opacity-50"
            >
              <Fingerprint className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {busy
                  ? "Saving Rewards..."
                  : passkeySaved
                    ? "Rewards Saved (Sync / Re-link Device Passkey)"
                    : "Save My Rewards (1-Tap Passkey · Survives Cache Clear)"}
              </span>
            </button>
          ) : null}

          {rewardKey ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E4D8C3] bg-white px-2.5 py-1.5 font-mono text-[11px]">
              <span className="inline-flex items-center gap-1 text-[#5C3D26] font-bold">
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                Key: {rewardKey}
              </span>
              <span className="text-[10px] text-[#7A6A5A]">Bookmark / Screenshot</span>
            </div>
          ) : null}

          {rewardMsg ? (
            <p className="m-0 text-[11px] font-semibold text-[#2E7D32]">{rewardMsg}</p>
          ) : null}
        </div>
      ) : null}

      {whatsappReceiptsEnabled && !isNoDetailsMode ? (
        <div
          data-testid="customer-whatsapp-receipt-box"
          className="flex flex-col gap-2 border-t border-dashed border-[#E4D8C3] pt-2.5"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 font-bold text-[#3B2A1E]">
              <MessageCircle className="h-4 w-4 text-[#2E7D32]" aria-hidden="true" />
              <span>
                WhatsApp Receipt:{" "}
                <span className="font-mono text-[11px]">
                  {whatsappStatus || "NOT_REQUESTED"}
                </span>
                {whatsappMaskedPhone ? ` (${whatsappMaskedPhone})` : ""}
              </span>
            </span>
            {whatsappStatus ? (
              <button
                type="button"
                data-testid="customer-resend-wa-btn"
                disabled={busy}
                onClick={() => void handleResendWhatsApp()}
                className="inline-flex items-center gap-1 rounded-full border border-[#CBE3D1] bg-[#EEF6EC] px-2.5 py-1 text-[10.5px] font-bold text-[#2E7D32] cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Resend</span>
              </button>
            ) : null}
          </div>
          <div className="flex gap-1.5">
            <input
              type="tel"
              value={waPhoneInput}
              onChange={(e) => setWaPhoneInput(e.target.value)}
              placeholder={
                whatsappStatus === "UNDELIVERABLE_NO_WHATSAPP"
                  ? "Not on WhatsApp — enter new mobile or Download PDF"
                  : "Send / Change WhatsApp mobile (+91...)"
              }
              className="h-8 min-w-0 flex-1 rounded-lg border border-[#E4D8C3] bg-white px-2 text-[11px]"
            />
            <button
              type="button"
              disabled={busy || !waPhoneInput.trim()}
              onClick={() => void handleResendWhatsApp(waPhoneInput)}
              className="h-8 shrink-0 rounded-lg bg-[#2E7D32] px-2.5 text-[11px] font-bold text-white disabled:opacity-50 cursor-pointer"
            >
              Send
            </button>
          </div>
          {waNotice ? (
            <p className="m-0 text-[11px] font-semibold text-[#5C3D26]">{waNotice}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
