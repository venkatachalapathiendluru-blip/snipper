import type { HlcSignal } from '../engine/hlcReplay.ts';
import type { SnipperRecord } from '../engine/snipper.ts';

export interface HlcPlan {
  record: SnipperRecord;
  expiry: string;
  lotSize: number;
}

export interface HlcWatch {
  account: string;
  registeredIp: boolean;
  market: string;
  plan: HlcPlan;
  message: string;
  checkedAt: number;
  lastClose?: number;
  quotes?: { spot: number; ce: number; pe: number };
  signals: HlcSignal[];
  submitted?: {
    signal: HlcSignal;
    limit: number;
    status: string;
    id?: string;
    filled?: number;
    average?: number;
  };
}

export interface HlcTicket {
  id: string;
  account: string;
  signal: HlcSignal;
  contract: string;
  expiry: string;
  quantity: number;
  limit: number;
  total: number;
  spot: number;
  expires: number;
}
