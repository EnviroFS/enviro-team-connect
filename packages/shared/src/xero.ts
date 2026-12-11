import { z } from 'zod';

export interface XeroStatus {
  configured: boolean;
  connected: boolean;
  tenantName: string | null;
  connectedAt: string | null;
  connectedBy: string | null;
  lastSyncAt: string | null;
}

export type XeroImportAction = 'create' | 'update' | 'suspend' | 'unchanged' | 'skip';

export interface XeroEmployeePreview {
  xeroEmployeeId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  startDate: string | null;
  endDate: string | null;
  xeroStatus: string;
  action: XeroImportAction;
  /** Why it will be skipped, or what will change. */
  detail: string;
  matchedUserId: string | null;
}

export const xeroImportSchema = z.object({
  xeroEmployeeIds: z.array(z.string().min(1).max(64)).min(1, 'Pick at least one person').max(1000),
});

export interface XeroImportResult {
  created: number;
  updated: number;
  suspended: number;
  skipped: { xeroEmployeeId: string; reason: string }[];
}
