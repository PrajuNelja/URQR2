import { publicApiClient, isMockApiEnabled, mapCustomerApiError } from "./customerApi";

export interface PublicLoyaltyPolicy {
  hotelId?: string;
  loyaltyEnabled: boolean;
  whatsappReceiptsEnabled: boolean;
  detailsMode: "NO_DETAILS_ANONYMOUS" | "OPTIONAL_DETAILS" | "REQUIRED_DETAILS" | string;
  pointsPer100Inr: number;
  redeemValuePaisePerPoint: number;
  minRedeemPoints: number;
  maxRedeemPercent: number;
  otpSmsEnabled?: boolean;
  otpWhatsappEnabled?: boolean;
}

export interface PublicWalletView {
  walletId: string;
  walletType: "PHONE" | "ANONYMOUS" | string;
  maskedPhone?: string | null;
  customerName?: string | null;
  publicRewardKey?: string | null;
  pointsBalance: number;
  lockedPoints: number;
  availablePoints: number;
  availableValuePaise: number;
  expiresAt?: string | null;
}

export interface AnonymousWalletIssueResponse {
  wallet: PublicWalletView;
  anonymousToken: string;
  passkeyBound: boolean;
}

export interface PublicOtpChallengeResponse {
  challengeId: string;
  maskedPhone: string;
  channel: "SMS" | "WHATSAPP" | string;
  expiresAt: string;
  devOtpCode?: string | null;
}

export interface PublicWhatsAppDeliveryStatus {
  id: string;
  phoneE164?: string | null;
  maskedPhone?: string | null;
  receiptNumber?: string | null;
  status: string;
  attemptCount: number;
  lastSentAt?: string | null;
  errorCode?: string | null;
}

export interface LoyaltyScopeParams {
  chairCode?: string | null;
  t?: string | null;
  hotelCode?: string | null;
  tableCode?: string | null;
  qrToken?: string | null;
}

function buildScopeBody(scope: LoyaltyScopeParams) {
  return {
    ...(scope.chairCode ? { chairCode: scope.chairCode } : {}),
    ...(scope.t ? { chairSecret: scope.t } : {}),
    ...(scope.hotelCode ? { hotelCode: scope.hotelCode } : {}),
    ...(scope.tableCode ? { tableCode: scope.tableCode } : {}),
    ...(scope.qrToken ? { qrToken: scope.qrToken } : {}),
  };
}

export async function fetchPublicLoyaltyPolicy(
  scope: LoyaltyScopeParams,
): Promise<PublicLoyaltyPolicy> {
  if (isMockApiEnabled()) {
    return {
      loyaltyEnabled: true,
      whatsappReceiptsEnabled: true,
      detailsMode: "OPTIONAL_DETAILS",
      pointsPer100Inr: 5,
      redeemValuePaisePerPoint: 100,
      minRedeemPoints: 10,
      maxRedeemPercent: 100,
    };
  }
  try {
    const { data } = await publicApiClient.get<PublicLoyaltyPolicy>(
      "/public/loyalty/policy",
      {
        params: {
          ...(scope.chairCode ? { chairCode: scope.chairCode } : {}),
          ...(scope.t ? { t: scope.t } : {}),
          ...(scope.hotelCode ? { hotelCode: scope.hotelCode } : {}),
          ...(scope.tableCode ? { tableCode: scope.tableCode } : {}),
          ...(scope.qrToken ? { qr_token: scope.qrToken } : {}),
        },
      },
    );
    return data;
  } catch (err) {
    throw mapCustomerApiError(err);
  }
}

export async function issueOrLoadAnonymousWallet(
  scope: LoyaltyScopeParams,
  anonymousToken?: string | null,
): Promise<AnonymousWalletIssueResponse> {
  if (isMockApiEnabled()) {
    return {
      wallet: {
        walletId: "LW-MOCK-ANON",
        walletType: "ANONYMOUS",
        publicRewardKey: "URQR-RWD-748291",
        pointsBalance: 50,
        lockedPoints: 0,
        availablePoints: 50,
        availableValuePaise: 5000,
      },
      anonymousToken: anonymousToken || "mock-anon-token-1",
      passkeyBound: false,
    };
  }
  try {
    const { data } = await publicApiClient.post<AnonymousWalletIssueResponse>(
      "/public/loyalty/wallet/anonymous",
      {
        ...buildScopeBody(scope),
        ...(anonymousToken ? { anonymousToken } : {}),
      },
    );
    return data;
  } catch (err) {
    throw mapCustomerApiError(err);
  }
}

export async function lookupPublicLoyaltyWallet(
  scope: LoyaltyScopeParams,
  query: { phone?: string; rewardKey?: string },
): Promise<PublicWalletView | null> {
  if (isMockApiEnabled()) {
    return null;
  }
  try {
    const { data } = await publicApiClient.post<{
      found: boolean;
      wallet: PublicWalletView | null;
    }>("/public/loyalty/wallet/lookup", {
      ...buildScopeBody(scope),
      ...(query.phone ? { phone: query.phone } : {}),
      ...(query.rewardKey ? { rewardKey: query.rewardKey } : {}),
    });
    return data.found ? data.wallet : null;
  } catch (err) {
    throw mapCustomerApiError(err);
  }
}

export async function claimReceiptRewardCodePublic(
  scope: LoyaltyScopeParams,
  params: {
    claimCode: string;
    walletId?: string;
    phone?: string;
    anonymousToken?: string | null;
  },
): Promise<{
  wallet: PublicWalletView;
  creditedPoints: number;
  creditedValuePaise: number;
  anonymousToken?: string | null;
}> {
  if (isMockApiEnabled()) {
    return {
      wallet: {
        walletId: params.walletId ?? "LW-MOCK-CLAIM",
        walletType: "ANONYMOUS",
        publicRewardKey: "URQR-RWD-748291",
        pointsBalance: 50,
        lockedPoints: 0,
        availablePoints: 50,
        availableValuePaise: 5000,
      },
      creditedPoints: 50,
      creditedValuePaise: 5000,
      anonymousToken: params.anonymousToken ?? "mock-anon-token-claim",
    };
  }
  try {
    const { data } = await publicApiClient.post<{
      wallet: PublicWalletView;
      creditedPoints: number;
      creditedValuePaise: number;
      anonymousToken?: string | null;
    }>("/public/loyalty/claim-code", {
      ...buildScopeBody(scope),
      ...params,
    });
    return data;
  } catch (err) {
    throw mapCustomerApiError(err);
  }
}

export async function sendRedeemOtpPublic(
  scope: LoyaltyScopeParams,
  phone: string,
  channel: "SMS" | "WHATSAPP" = "WHATSAPP",
): Promise<PublicOtpChallengeResponse> {
  if (isMockApiEnabled()) {
    return {
      challengeId: "LOTP-MOCK-1",
      maskedPhone: "+91 ••••• 3210",
      channel,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      devOtpCode: "123456",
    };
  }
  try {
    const { data } = await publicApiClient.post<PublicOtpChallengeResponse>(
      "/public/loyalty/otp/send",
      {
        ...buildScopeBody(scope),
        phone,
        channel,
      },
    );
    return data;
  } catch (err) {
    throw mapCustomerApiError(err);
  }
}

export async function verifyRedeemOtpPublic(
  scope: LoyaltyScopeParams,
  params: { challengeId: string; phone: string; otpCode: string },
): Promise<{ challengeId: string; verified: boolean }> {
  if (isMockApiEnabled()) {
    return { challengeId: params.challengeId, verified: true };
  }
  try {
    const { data } = await publicApiClient.post<{
      challengeId: string;
      verified: boolean;
    }>("/public/loyalty/otp/verify", {
      ...buildScopeBody(scope),
      ...params,
    });
    return data;
  } catch (err) {
    throw mapCustomerApiError(err);
  }
}

export async function resendPublicWhatsAppReceipt(
  orderId: string,
  trackingToken: string,
  payload: { paymentGroupId?: string; phone?: string },
): Promise<PublicWhatsAppDeliveryStatus> {
  if (isMockApiEnabled()) {
    return {
      id: "WAD-MOCK-1",
      maskedPhone: "+91 ••••• 3210",
      status: "SENT",
      attemptCount: 1,
    };
  }
  try {
    const { data } = await publicApiClient.post<PublicWhatsAppDeliveryStatus>(
      "/public/loyalty/whatsapp/resend",
      payload,
      { params: { orderId, token: trackingToken } },
    );
    return data;
  } catch (err) {
    throw mapCustomerApiError(err);
  }
}

// ─── WebAuthn 1-Tap Device Passkey ("Save My Rewards" Without Phone/Cache Wipe Proof) ─

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const raw = atob(b64 + pad);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.credentials?.create) &&
    Boolean(navigator.credentials?.get)
  );
}

/**
 * Scenario 5.5 / 5.6: One-Tap "Save My Rewards" — creates a hardware/OS Keychain ES256
 * passkey tied ONLY to this browser origin + OS user profile (no name/phone collected!),
 * surviving full browser cache/history wipe and identical phone hardware collisions.
 */
export async function registerDeviceRewardsPasskey(
  scope: LoyaltyScopeParams,
  walletId: string,
): Promise<{ credentialId: string; publicRewardKey?: string | null }> {
  if (!isWebAuthnSupported()) {
    throw new Error("Biometric Device Passkey is unavailable on this browser; save your Reward Key instead.");
  }
  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);
  const userId = new TextEncoder().encode(walletId.slice(0, 32));
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: toArrayBuffer(challenge),
      rp: { name: "URQR Dining Rewards" },
      user: {
        id: toArrayBuffer(userId),
        name: `URQR Rewards (${walletId.slice(-6)})`,
        displayName: "URQR Dining Rewards",
      },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "preferred",
      },
      timeout: 60000,
    },
  })) as PublicKeyCredential | null;

  if (!cred) {
    throw new Error("Passkey setup was cancelled.");
  }
  const response = cred.response as AuthenticatorAttestationResponse;
  const spkiBuffer = response.getPublicKey?.();
  if (!spkiBuffer) {
    throw new Error("Browser did not return SPKI public key; copy your Reward Key instead.");
  }
  const publicKeySpki = bytesToBase64(new Uint8Array(spkiBuffer));
  const credentialId = cred.id;
  const { data } = await publicApiClient.post<{
    walletId: string;
    publicRewardKey: string;
    credentialId: string;
    saved: boolean;
  }>("/public/loyalty/passkey/register", {
    ...buildScopeBody(scope),
    walletId,
    credentialId,
    publicKeySpki,
    deviceLabel: navigator.userAgent.slice(0, 60),
  });
  return { credentialId: data.credentialId, publicRewardKey: data.publicRewardKey };
}

export async function restoreDeviceRewardsPasskey(
  scope: LoyaltyScopeParams,
  preferredCredentialId?: string | null,
): Promise<AnonymousWalletIssueResponse> {
  if (!isWebAuthnSupported()) {
    throw new Error("Passkey restore is not supported on this browser.");
  }
  const challengeBytes = new Uint8Array(24);
  crypto.getRandomValues(challengeBytes);
  const challengeB64Url = bytesToBase64(challengeBytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: toArrayBuffer(challengeBytes),
      allowCredentials: preferredCredentialId
        ? [{ type: "public-key", id: toArrayBuffer(base64UrlToBytes(preferredCredentialId)) }]
        : undefined,
      userVerification: "preferred",
      timeout: 60000,
    },
  })) as PublicKeyCredential | null;

  if (!assertion) {
    throw new Error("No passkey selected.");
  }
  const resp = assertion.response as AuthenticatorAssertionResponse;
  const { data } = await publicApiClient.post<AnonymousWalletIssueResponse>(
    "/public/loyalty/passkey/restore",
    {
      ...buildScopeBody(scope),
      credentialId: assertion.id,
      challenge: challengeB64Url,
      authenticatorData: bytesToBase64(new Uint8Array(resp.authenticatorData)),
      clientDataJson: bytesToBase64(new Uint8Array(resp.clientDataJSON)),
      signature: bytesToBase64(new Uint8Array(resp.signature)),
    },
  );
  return data;
}

export async function attachOrderLoyaltyGuestContext(params: {
  orders: Array<{ orderId: string; trackingToken: string }>;
  customerName?: string;
  customerPhone?: string;
  walletId?: string;
  anonymousToken?: string;
  redeemDiscountPaise?: number;
  otpChallengeId?: string;
}): Promise<{
  customerName?: string | null;
  maskedPhone?: string | null;
  walletId?: string | null;
  loyaltyAppliedPaise: number;
  netPayablePaise: number;
}> {
  if (isMockApiEnabled()) {
    return {
      customerName: params.customerName ?? null,
      maskedPhone: null,
      walletId: params.walletId ?? null,
      loyaltyAppliedPaise: params.redeemDiscountPaise ?? 0,
      netPayablePaise: 0,
    };
  }
  try {
    const { data } = await publicApiClient.post<{
      customerName?: string | null;
      maskedPhone?: string | null;
      walletId?: string | null;
      loyaltyAppliedPaise: number;
      netPayablePaise: number;
    }>("/public/loyalty/attach-order", params);
    return data;
  } catch (err) {
    throw mapCustomerApiError(err);
  }
}
