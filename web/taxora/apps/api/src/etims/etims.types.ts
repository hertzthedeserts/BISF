// Shared types for the eTIMS module. An "adapter" is one way of talking to
// a control unit: the local simulator, or KRA's OSCU API. The service never
// knows which one it's using beyond the mode it records on each submission.

export type EtimsMode = 'SIMULATOR' | 'OSCU';

export const ETIMS_ADAPTERS = Symbol('ETIMS_ADAPTERS');

export interface DeviceIdentity {
  kraPin: string;       // tin
  branchId: string;     // bhfId
  deviceSerial: string; // dvcSrlNo
}

export interface DeviceCredentials {
  kraPin: string;
  branchId: string;
  cmcKey: string | null; // decrypted only for the duration of a call
}

export interface InitializeResult {
  sdcId: string;
  mrcNo: string | null;
  cmcKey: string | null;
}

export interface SaleReceipt {
  receiptNo: number;
  totalReceiptNo: number;
  internalData: string;
  receiptSignature: string;
  sdcDateTime: string;
  raw: unknown; // full response body, stored for audit/debugging
}

/**
 * A failed call. `retryable` decides between "try again later" (network
 * trouble, timeouts, 5xx) and "this will never succeed as-is" (KRA rejected
 * the data) — the latter goes straight to FAILED for a human to look at.
 */
export class EtimsError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly raw?: unknown) {
    super(message);
    this.name = 'EtimsError';
  }
}

export interface EtimsAdapter {
  readonly mode: EtimsMode;
  /** Whether this adapter can be used in this deployment (e.g. OSCU needs a base URL). */
  isAvailable(): boolean;
  initialize(device: DeviceIdentity): Promise<InitializeResult>;
  submitSale(creds: DeviceCredentials, payload: SalesPayload): Promise<SaleReceipt>;
}

// ---- OSCU "save sales transaction" request body ---------------------------
// Field names follow KRA's OSCU specification. See docs/ETIMS.md for which
// parts are confirmed and which must be verified in the KRA sandbox.

export type KraTaxType = 'A' | 'B' | 'C' | 'D' | 'E';

export interface SalesItem {
  itemSeq: number;
  itemCd: string | null;
  itemClsCd: string | null;
  itemNm: string;
  bcd: string | null;
  pkgUnitCd: string;
  pkg: number;
  qtyUnitCd: string;
  qty: number;
  prc: number;
  splyAmt: number;
  dcRt: number;
  dcAmt: number;
  isrccCd: null;
  isrccNm: null;
  isrcRt: null;
  isrcAmt: null;
  taxTyCd: KraTaxType;
  taxblAmt: number;
  taxAmt: number;
  totAmt: number;
}

export interface SalesPayload {
  tin: string;
  bhfId: string;
  invcNo: number;
  orgInvcNo: number;
  custTin: string | null;
  custNm: string;
  salesTyCd: 'N';
  rcptTyCd: 'S' | 'R';
  pmtTyCd: string;
  salesSttsCd: '02';
  cfmDt: string;
  salesDt: string;
  stockRlsDt: null;
  cnclReqDt: null;
  cnclDt: null;
  rfdDt: string | null;
  rfdRsnCd: string | null;
  totItemCnt: number;
  taxblAmtA: number; taxblAmtB: number; taxblAmtC: number; taxblAmtD: number; taxblAmtE: number;
  taxRtA: number; taxRtB: number; taxRtC: number; taxRtD: number; taxRtE: number;
  taxAmtA: number; taxAmtB: number; taxAmtC: number; taxAmtD: number; taxAmtE: number;
  totTaxblAmt: number;
  totTaxAmt: number;
  totAmt: number;
  prchrAcptcYn: 'N';
  remark: string | null;
  regrId: string;
  regrNm: string;
  modrId: string;
  modrNm: string;
  receipt: {
    custTin: string | null;
    custMblNo: string | null;
    rptNo: number;
    trdeNm: string | null;
    adrs: string | null;
    topMsg: string | null;
    btmMsg: string | null;
    prchrAcptcYn: 'N';
  };
  itemList: SalesItem[];
}
