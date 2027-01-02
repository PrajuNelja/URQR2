import { z } from "zod";
import { apiClient } from "./apiClient";
import { KitchenTicketSchema, type KitchenTicket, type KitchenStatus } from "../Types/kitchen";
import type { KitchenStation } from "../Config/kitchenConfig";

const TicketListSchema = z.array(KitchenTicketSchema);
const KitchenStationListSchema = z.array(z.object({
  code: z.string().min(2).max(32),
  label: z.string().min(1).max(80),
  active: z.boolean(),
  includedInPlan: z.boolean().optional().default(false),
}));

export async function fetchKitchenStations(signal?: AbortSignal) {
  const response = await apiClient.get<unknown>("/kitchen/stations", { signal });
  return KitchenStationListSchema.parse(response.data);
}

export async function fetchKitchenOrders(signal?: AbortSignal, station: KitchenStation = "ALL"): Promise<KitchenTicket[]> {
  const response = await apiClient.get<unknown>("/kitchen/orders", {
    params: { includeServed: false, station },
    signal,
  });
  return TicketListSchema.parse(response.data);
}

export async function updateKitchenItemStatus(
  ticketId: string,
  itemId: string,
  kitchenStatus: KitchenStatus,
): Promise<KitchenTicket> {
  const response = await apiClient.patch<unknown>(
    "/kitchen/orders/" +
      encodeURIComponent(ticketId) +
      "/items/" +
      encodeURIComponent(itemId) +
      "/status",
    { kitchenStatus },
  );
  return KitchenTicketSchema.parse(response.data);
}

export async function updateKitchenTicketStatus(
  ticketId: string,
  kitchenStatus: KitchenStatus,
): Promise<KitchenTicket> {
  const response = await apiClient.patch<unknown>(
    "/kitchen/orders/" + encodeURIComponent(ticketId) + "/status",
    { kitchenStatus },
  );
  return KitchenTicketSchema.parse(response.data);
}
