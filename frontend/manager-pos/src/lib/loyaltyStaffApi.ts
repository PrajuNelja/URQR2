import { apiClient } from "./apiClient";

export interface StaffLoyaltyPolicy {
  hotelId: string;
  loyaltyEnabled: boolean;
  whatsappReceiptsEnabled: boolean;
  detailsMode: "NO_DETAILS_ANONYMOUS" | "OPTIONAL_DETAILS" | "REQUIRED_DETAILS" | string;
  pointsPer100Inr: number;
  redeemValuePaisePerPoint: number;
  minRedeemPoints: number;
  maxRedeemPercent: number;
  expiryDays: number;
}

export interface StaffWalletView {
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

export interface WhatsAppDeliveryStatus {
  id: string;
  phoneE164?: string | null;
  maskedPhone?: string | null;
  receiptNumber?: string | null;
  status: string;
  attemptCount: number;
  lastSentAt?: string | null;
  errorCode?: string | null;
}

export async function getStaffLoyaltyPolicy(): Promise<StaffLoyaltyPolicy> {
  const { data } = await apiClient.get<StaffLoyaltyPolicy>("/loyalty/policy");
  return data;
}

export async function lookupStaffLoyalty(params: {
  phone?: string;
  rewardKey?: string;
}): Promise<StaffWalletView | null> {
  const { data } = await apiClient.get<{ found: boolean; wallet: StaffWalletView | null }>(
    "/loyalty/lookup",
    { params },
  );
  return data.found ? data.wallet : null;
}

export async function claimStaffReceiptCode(params: {
  claimCode: string;
  walletId?: string;
  phone?: string;
}): Promise<{ wallet: StaffWalletView; creditedPoints: number; creditedValuePaise: number }> {
  const { data } = await apiClient.post<{
    wallet: StaffWalletView;
    creditedPoints: number;
    creditedValuePaise: number;
  }>("/loyalty/claim-code", params);
  return data;
}

export async function getOrderWhatsAppStatus(
  orderId: string,
  paymentGroupId?: string,
): Promise<WhatsAppDeliveryStatus | null> {
  const { data } = await apiClient.get<{
    queued?: boolean;
    available?: boolean;
    delivery: WhatsAppDeliveryStatus | null;
  }>(`/loyalty/orders/${encodeURIComponent(orderId)}/whatsapp`, {
    params: paymentGroupId ? { paymentGroupId } : undefined,
  });
  return Boolean(data.queued ?? data.available) && data.delivery ? data.delivery : null;
}

export async function resendOrderWhatsAppReceipt(
  orderId: string,
  payload: { paymentGroupId?: string; phone?: string },
): Promise<WhatsAppDeliveryStatus> {
  const { data } = await apiClient.post<WhatsAppDeliveryStatus>(
    `/loyalty/orders/${encodeURIComponent(orderId)}/whatsapp/resend`,
    payload,
  );
  return data;
}
