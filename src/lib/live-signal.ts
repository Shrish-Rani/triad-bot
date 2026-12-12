export type LiveSetup = {
  buy: boolean;
  confidence: number;
  rsi: number | null;
  tsi: number | null;
  stoch: number | null;
  monthTsi: number | null;
  monthStoch: number | null;
  yearTsiLow: number | null;
  yearStochLow: number | null;
  reason: string;
};

export type ReplayTrade = {
  entryTime: number;
  entryPrice: number;
  exitTime: number | null;
  exitPrice: number | null;
  pnlPct: number | null;
  closed: boolean;
  tsi: number;
  stoch: number;
  rsi: number | null;
  confidence: number;
};
