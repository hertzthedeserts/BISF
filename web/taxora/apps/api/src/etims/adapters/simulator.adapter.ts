import { createHash, randomBytes } from 'crypto';
import { DeviceCredentials, DeviceIdentity, EtimsAdapter, InitializeResult, SaleReceipt, SalesPayload } from '../etims.types';
import { formatEat } from '../etims-payload';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const randomCode = (len: number) => Array.from(randomBytes(len), (b) => B32[b % 32]).join('');

/**
 * A local stand-in for a KRA control unit, so the whole flow (queue,
 * receipt data, PDF, QR) can be built and demoed without KRA credentials.
 * Every ID it hands out starts with "SIM" and every PDF it touches is
 * stamped as not valid for tax purposes.
 */
export class SimulatorAdapter implements EtimsAdapter {
  readonly mode = 'SIMULATOR' as const;

  isAvailable() {
    return true;
  }

  async initialize(device: DeviceIdentity): Promise<InitializeResult> {
    const h = createHash('sha256').update(`${device.kraPin}|${device.branchId}|${device.deviceSerial}`).digest('hex');
    return { sdcId: `SIMCU${h.slice(0, 8).toUpperCase()}`, mrcNo: `SIMMRC${h.slice(8, 14).toUpperCase()}`, cmcKey: null };
  }

  async submitSale(_creds: DeviceCredentials, payload: SalesPayload): Promise<SaleReceipt> {
    const receipt = {
      curRcptNo: payload.invcNo,
      totRcptNo: payload.invcNo,
      intrlData: randomCode(26),
      rcptSign: randomCode(16),
      sdcDateTime: formatEat(new Date(), true),
    };
    return {
      receiptNo: receipt.curRcptNo,
      totalReceiptNo: receipt.totRcptNo,
      internalData: receipt.intrlData,
      receiptSignature: receipt.rcptSign,
      sdcDateTime: receipt.sdcDateTime,
      raw: { resultCd: '000', resultMsg: 'SIMULATED — not sent to KRA', data: receipt },
    };
  }
}
