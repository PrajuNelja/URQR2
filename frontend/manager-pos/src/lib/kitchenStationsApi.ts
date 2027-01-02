import { z } from "zod";
import { apiClient } from "./apiClient";

export const KITCHEN_STATIONS_QUERY_KEY = ["pos", "kitchen", "stations"] as const;

export const KitchenStationDtoSchema = z.object({
  code: z.string().min(2).max(32),
  label: z.string().min(1).max(80),
  active: z.boolean(),
  sortOrder: z.number().int().optional().default(0),
  includedInPlan: z.boolean().optional().default(false),
});
export type KitchenStationDto = z.infer<typeof KitchenStationDtoSchema>;

export interface KitchenStationOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export async function getKitchenStations(
  signal?: AbortSignal,
): Promise<KitchenStationDto[]> {
  const response = await apiClient.get<unknown>("/kitchen/stations", {
    signal,
  });
  return z.array(KitchenStationDtoSchema).parse(response.data);
}

export function buildStationOptions(
  stations: readonly KitchenStationDto[] | undefined,
  fallback: readonly KitchenStationOption[],
): KitchenStationOption[] {
  if (!stations) {
    return fallback.map((option) => option.value === "ALL"
      ? { ...option, disabled: false }
      : {
          ...option,
          label: option.label + " · Plan status unavailable",
          disabled: true,
        });
  }
  const active = stations.filter((s) => s.active || !s.includedInPlan);
  return [
    { value: "ALL", label: "All Stations" },
    ...active.map((s) => ({
      value: s.code,
      label: s.includedInPlan ? s.label : s.label + " · Not in plan",
      disabled: !s.includedInPlan,
    })),
  ];
}
