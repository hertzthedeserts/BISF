import { DeviceCredentials, DeviceIdentity, EtimsAdapter, EtimsError, InitializeResult, SaleReceipt, SalesPayload } from '../etims.types';

/**
 * KRA eTIMS OSCU (Online Sales Control Unit) client.
 *
 * Endpoint paths, headers and response fields follow KRA's OSCU
 * specification as we understand it. They have NOT been run against the
 * KRA sandbox yet — do that with real sandbox credentials before any
 * tenant uses OSCU mode (checklist in docs/ETIMS.md). Adjust the
 * constants below if the spec version KRA gives you differs.
 *
 * Security: the base URL comes only from server configuration
 * (ETIMS_OSCU_BASE_URL), never from tenant input, and redirects are
 * refused, so this can't be pointed at internal hosts (SSRF).
 */
const PATHS = {
  initialize: '/selectInitOsdcInfo',
  saveSales: '/saveTrnsSalesOsdc',
};
const SUCCESS = '000';

interface OscuResponse {
  resultCd?: string;
  resultMsg?: string;
  data?: any;
}

export class OscuAdapter implements EtimsAdapter {
  readonly mode = 'OSCU' as const;

  private get baseUrl(): string | undefined {
    return process.env.ETIMS_OSCU_BASE_URL?.replace(/\/+$/, '') || undefined;
  }

  private get timeoutMs(): number {
    return Number(process.env.ETIMS_HTTP_TIMEOUT_MS ?? 15_000);
  }

  isAvailable() {
    return !!this.baseUrl;
  }

  async initialize(device: DeviceIdentity): Promise<InitializeResult> {
    const res = await this.post(PATHS.initialize, {}, {
      tin: device.kraPin, bhfId: device.branchId, dvcSrlNo: device.deviceSerial,
    });
    const info = res.data?.info ?? res.data ?? {};
    if (!info.sdcId) throw new EtimsError('KRA accepted the request but returned no control unit ID (sdcId)', false, res);
    return { sdcId: String(info.sdcId), mrcNo: info.mrcNo ? String(info.mrcNo) : null, cmcKey: info.cmcKey ? String(info.cmcKey) : null };
  }

  async submitSale(creds: DeviceCredentials, payload: SalesPayload): Promise<SaleReceipt> {
    if (!creds.cmcKey) throw new EtimsError('Device has no communication key; initialize it again', false);
    const res = await this.post(PATHS.saveSales, { tin: creds.kraPin, bhfId: creds.branchId, cmcKey: creds.cmcKey }, payload);
    const d = res.data ?? {};
    const receiptNo = Number(d.rcptNo ?? d.curRcptNo);
    if (!Number.isFinite(receiptNo) || !d.rcptSign) {
      throw new EtimsError('KRA response is missing receipt number or signature', false, res);
    }
    return {
      receiptNo,
      totalReceiptNo: Number(d.totRcptNo ?? receiptNo),
      internalData: String(d.intrlData ?? ''),
      receiptSignature: String(d.rcptSign),
      sdcDateTime: String(d.sdcDateTime ?? d.vsdcRcptPbctDate ?? ''),
      raw: res,
    };
  }

  private async post(path: string, headers: Record<string, string>, body: unknown): Promise<OscuResponse> {
    const base = this.baseUrl;
    if (!base) throw new EtimsError('OSCU is not configured on this server (ETIMS_OSCU_BASE_URL)', false);

    let res: Response;
    try {
      res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      const reason = e instanceof Error && e.name === 'TimeoutError' ? `timed out after ${this.timeoutMs}ms` : 'network error';
      throw new EtimsError(`Could not reach KRA eTIMS (${reason})`, true);
    }

    if (res.status >= 500 || res.status === 429) throw new EtimsError(`KRA eTIMS unavailable (HTTP ${res.status})`, true);
    const json = (await res.json().catch(() => null)) as OscuResponse | null;
    if (!res.ok) throw new EtimsError(`KRA eTIMS rejected the request (HTTP ${res.status})`, false, json);
    if (!json) throw new EtimsError('KRA eTIMS returned a response that is not JSON', true);
    if (json.resultCd !== SUCCESS) {
      throw new EtimsError(`KRA eTIMS error ${json.resultCd ?? '?'}: ${json.resultMsg ?? 'no message'}`, false, json);
    }
    return json;
  }
}
