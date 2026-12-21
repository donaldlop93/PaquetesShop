import { z } from 'zod';

export const PORTAL_ERROR_CODES = [
  'CARGOTRACK_PORTAL_DISABLED',
  'CARGOTRACK_PORTAL_NOT_CONFIGURED',
  'CARGOTRACK_PORTAL_INVALID_CONFIG',
  'CARGOTRACK_PORTAL_INVALID_INPUT',
  'CARGOTRACK_PORTAL_SESSION_EXPIRED',
  'CARGOTRACK_PORTAL_RATE_LIMITED',
  'CARGOTRACK_PORTAL_TIMEOUT',
  'CARGOTRACK_PORTAL_NETWORK_ERROR',
  'CARGOTRACK_PORTAL_HTTP_ERROR',
  'CARGOTRACK_PORTAL_PARSE_ERROR',
] as const;

export type CargoTrackPortalErrorCode = (typeof PORTAL_ERROR_CODES)[number];

export interface CargoTrackPortalError {
  ok: false;
  error: CargoTrackPortalErrorCode;
  status?: number;
}

export type CargoTrackPortalResult<T> = { ok: true; data: T } | CargoTrackPortalError;

export interface SearchWarehouseParams {
  trackingNumber?: string;
  warehouseId?: string;
  reference?: string;
  shipper?: string;
  consignee?: string;
  offset?: number;
}

export const warehouseRowSchema = z.object({
  warehouseId: z.string().trim().min(1),
  date: z.string().nullable(),
  consignee: z.string(),
  pieces: z.number().int().nonnegative().nullable(),
  weightLb: z.number().nonnegative().nullable(),
  chargeableWeightLb: z.number().nonnegative().nullable(),
  volume: z.number().nonnegative().nullable(),
  value: z.number().nonnegative().nullable(),
});

export type WarehouseRow = z.infer<typeof warehouseRowSchema>;

export const warehouseEventSchema = z.object({
  date: z.string(),
  time: z.string(),
  location: z.string(),
  description: z.string(),
});

export const warehouseDetailSchema = z.object({
  trackingNumber: z.string().nullable(),
  consignee: z.string().nullable(),
  reference: z.string().nullable(),
  pieces: z.number().int().nonnegative().nullable(),
  weightLb: z.number().nonnegative().nullable(),
  dimensions: z.string().nullable(),
  events: z.array(warehouseEventSchema),
  status: z.string(),
});

export type WarehouseEvent = z.infer<typeof warehouseEventSchema>;
export type WarehouseDetail = z.infer<typeof warehouseDetailSchema>;
