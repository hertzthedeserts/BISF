// Thin fetch wrapper — swap for a generated client once the API has an
// OpenAPI spec (Section 19 of the master prompt).
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem('accessToken');
}

export function clearSession() {
  sessionStorage.removeItem('accessToken');
  sessionStorage.removeItem('refreshToken');
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function handleUnauthorized(res: Response) {
  if (res.status === 401 && getToken()) {
    clearSession();
    window.location.href = '/login';
  }
}

export async function apiFetch(path: string, options: RequestInit = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...options.headers },
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    const msg = Array.isArray(body?.message) ? body.message.join('; ') : body?.message;
    throw new Error(msg ?? `Request failed: ${res.status}`);
  }
  return res.json();
}

/** Multipart upload (e.g. a statement CSV). The browser sets the multipart Content-Type itself. */
export async function apiUpload(path: string, file: File, field = 'file') {
  const form = new FormData();
  form.append(field, file);
  const res = await fetch(`${API_URL}${path}`, { method: 'POST', headers: authHeaders(), body: form });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    const msg = Array.isArray(body?.message) ? body.message.join('; ') : body?.message;
    throw new Error(msg ?? `Upload failed: ${res.status}`);
  }
  return res.json();
}

/** Fetches a binary (e.g. a PDF) with the auth header and opens it in a new tab. */
export async function openAuthedFile(path: string) {
  const win = window.open('', '_blank');
  const res = await fetch(`${API_URL}${path}`, { headers: authHeaders() });
  if (!res.ok) {
    win?.close();
    handleUnauthorized(res);
    throw new Error(`Download failed: ${res.status}`);
  }
  const url = URL.createObjectURL(await res.blob());
  if (win) win.location.href = url;
  else window.location.href = url;
}

// ---- shared types --------------------------------------------------------

export type TaxCategory = 'STANDARD' | 'ZERO_RATED' | 'EXEMPT';
export type DocType = 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';

export interface Customer {
  id: string; name: string; kraPin: string | null; email: string | null;
  phone: string | null; address: string | null; isActive: boolean; createdAt: string;
}

export interface Product {
  id: string; sku: string | null; name: string; description: string | null;
  unitPrice: string; taxCategory: TaxCategory; isActive: boolean;
}

export interface InvoiceLine {
  id: string; productId: string | null; description: string; quantity: string;
  unitPrice: string; discount: string; taxCategory: TaxCategory; taxRate: string;
  netAmount: string; taxAmount: string; grossAmount: string; explanation: string;
}

export interface Invoice {
  id: string; type: DocType; status: 'DRAFT' | 'ISSUED'; number: string | null;
  customerId: string; originalInvoiceId: string | null; issueDate: string; currency: string;
  subtotal: string; discountTotal: string; taxTotal: string; total: string; notes: string | null;
  etimsStatus: EtimsStatus; createdAt: string; issuedAt: string | null;
  lines?: InvoiceLine[]; customer?: Customer; etimsSubmission?: EtimsSubmission | null;
  // Phase 4 — null for drafts and credit notes
  amountPaid?: string | null; creditedAmount?: string | null; balance?: string | null;
  paymentStatus?: PaymentStatus | null; payments?: DocPayment[];
}

// ---- Payments (Phase 4) ------------------------------------------------------

export type PaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'CREDITED';
export type LineStatus = 'UNMATCHED' | 'PARTIAL' | 'MATCHED' | 'IGNORED';

export const PAYMENT_LABEL: Record<PaymentStatus, string> = {
  UNPAID: 'Unpaid', PARTIALLY_PAID: 'Part paid', PAID: 'Paid', CREDITED: 'Credited',
};
export const LINE_LABEL: Record<LineStatus, string> = {
  UNMATCHED: 'Unmatched', PARTIAL: 'Part matched', MATCHED: 'Matched', IGNORED: 'Ignored',
};

export interface PaymentAccount {
  id: string; kind: 'MPESA' | 'BANK'; name: string; identifier: string | null; currency: string; isActive: boolean;
}

export interface DocPayment {
  id: string; amount: string; method: 'AUTO' | 'MANUAL'; note: string | null; createdAt: string;
  line: { externalRef: string; transactionDate: string; counterpartyName: string | null; account: { name: string; kind: 'MPESA' | 'BANK' } };
}

export interface Suggestion { invoiceId: string; number: string; amount: string; score: number; reasons: string[] }

export interface StatementLine {
  id: string; accountId: string; externalRef: string; transactionDate: string; amount: string;
  reference: string | null; description: string | null; counterpartyName: string | null; counterpartyPhone: string | null;
  status: LineStatus; allocatedAmount: string; unallocatedAmount: string; ignoredReason: string | null;
  account: { name: string; kind: 'MPESA' | 'BANK'; currency: string };
  allocations: { id: string; invoiceId: string; amount: string; method: 'AUTO' | 'MANUAL'; note: string | null; invoice: { number: string; type: DocType } }[];
  suggestions: Suggestion[];
}

export interface OpenDocument {
  id: string; number: string; type: DocType; currency: string; total: string; balance: string; issueDate: string; customerName: string;
}

export interface ImportResult {
  id: string; fileName: string; rowCount: number; importedCount: number; duplicateCount: number;
  skippedCount: number; autoMatchedCount: number; createdAt: string; skipped?: { row: number; reason: string }[];
  account?: { name: string; kind: 'MPESA' | 'BANK' };
}

// ---- Permits (Phase 5) ---------------------------------------------------------

export type PermitKind = 'SINGLE_BUSINESS_PERMIT' | 'FIRE_SAFETY' | 'PUBLIC_HEALTH' | 'FOOD_HYGIENE' | 'SIGNAGE_ADVERTISING' | 'LIQUOR_LICENCE' | 'OTHER';
export type PermitStatus = 'PENDING' | 'ACTIVE' | 'EXPIRING' | 'EXPIRED' | 'RENEWED';

export const PERMIT_KIND_LABEL: Record<PermitKind, string> = {
  SINGLE_BUSINESS_PERMIT: 'Single Business Permit', FIRE_SAFETY: 'Fire safety certificate', PUBLIC_HEALTH: 'Public health licence',
  FOOD_HYGIENE: 'Food hygiene licence', SIGNAGE_ADVERTISING: 'Signage / advertising', LIQUOR_LICENCE: 'Liquor licence', OTHER: 'Other',
};
export const PERMIT_STATUS_LABEL: Record<PermitStatus, string> = {
  PENDING: 'Applied', ACTIVE: 'Valid', EXPIRING: 'Expiring soon', EXPIRED: 'Expired', RENEWED: 'Renewed',
};

export interface BusinessLocation { id: string; name: string; county: string; town: string | null; address: string | null; isActive: boolean }

export interface PermitDoc { id: string; fileName: string; mimeType: string; sizeBytes: number; createdAt: string }

export interface Permit {
  id: string; locationId: string; kind: PermitKind; name: string; issuingAuthority: string; permitNumber: string | null;
  validFrom: string | null; validUntil: string | null; feePaid: string | null; feePaidOn: string | null;
  paymentReference: string | null; renewalLeadDays: number; notes: string | null;
  status: PermitStatus; daysUntilExpiry: number | null;
  location: { id: string; name: string; county: string };
  replacesPermit: { id: string; name: string; validUntil: string | null } | null;
  _count?: { documents: number }; documents?: PermitDoc[];
}

export interface PermitsSummary {
  counts: Record<PermitStatus, number>; feesThisYear: string; year: number;
  needsAction: { id: string; name: string; status: PermitStatus; validUntil: string | null; daysUntilExpiry: number | null; location: { name: string; county: string } }[];
}

// ---- Billing (Phase 6) ----------------------------------------------------------

export interface Plan {
  id: string; code: string; name: string; description: string | null; priceMonthly: string;
  maxDocumentsPerMonth: number | null; maxPaymentAccounts: number | null; maxLocations: number | null; maxUsers: number | null;
}

export type SubscriptionStatus = 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED';

export interface BillingInvoice {
  id: string; number: string; periodStart: string; periodEnd: string; amount: string; vatAmount: string; total: string;
  status: 'OPEN' | 'PAID' | 'VOID'; dueAt: string; paidAt: string | null; paymentMethod: string | null; plan?: { name: string };
}

export interface BillingOverview {
  subscription: {
    id: string; status: SubscriptionStatus; trialEndsAt: string; currentPeriodStart: string | null; currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean; plan: Plan; pendingPlan: Plan | null;
  };
  restricted: boolean; restrictedSince: string | null; trialDaysLeft: number | null;
  usage: { documentsThisMonth: number; paymentAccounts: number; locations: number; users: number };
  openInvoices: BillingInvoice[]; amountDue: string; simulatedPayments: boolean; message?: string;
}

export const SUBSCRIPTION_LABEL: Record<SubscriptionStatus, string> = {
  TRIALING: 'Free trial', ACTIVE: 'Active', PAST_DUE: 'Payment overdue', CANCELLED: 'Cancelled',
};

// ---- Integrations (Phase 7) ---------------------------------------------------

export interface ApiKey {
  id: string; kind: 'API' | 'SCIM'; name: string; prefix: string; permissions: string[]; expiresAt: string | null;
  lastUsedAt: string | null; revokedAt: string | null; createdAt: string; key?: string;
}

export interface SsoConfig {
  connection: null | {
    issuer: string; clientId: string; allowedDomains: string[]; autoProvision: boolean; defaultRole: 'STAFF' | 'ADMIN';
    enforced: boolean; enabled: boolean; hasClientSecret: boolean; updatedAt: string;
  };
  redirectUri: string;
}

/** Platform admin console calls: separate token, never mixed with the tenant session. */
export async function adminFetch(path: string, options: RequestInit = {}) {
  const token = typeof window !== 'undefined' ? sessionStorage.getItem('platformToken') : null;
  const res = await fetch(`${API_URL}/admin${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers },
  });
  if (res.status === 401 && token) {
    sessionStorage.removeItem('platformToken');
    window.location.href = '/admin/login';
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(Array.isArray(body?.message) ? body.message.join('; ') : body?.message ?? `Request failed: ${res.status}`);
  return body;
}

export interface PaymentsSummary {
  lines: Record<LineStatus, number>; unallocatedAmount: string; openDocuments: number; outstandingAmount: string;
}

// ---- eTIMS (Phase 3) -------------------------------------------------------

export type EtimsStatus = 'NOT_SUBMITTED' | 'PENDING' | 'SUBMITTED' | 'FAILED';
export type EtimsMode = 'SIMULATOR' | 'OSCU';

export interface EtimsSubmission {
  id: string; status: EtimsStatus; mode: EtimsMode; sdcId: string; traderInvoiceNo: number;
  attempts: number; nextAttemptAt: string; lastError: string | null;
  receiptNo: number | null; totalReceiptNo: number | null; internalData: string | null;
  receiptSignature: string | null; cuInvoiceNo: string | null; sdcDateTime: string | null;
  qrData: string | null; submittedAt: string | null;
  // Only on the /etims/submissions endpoints:
  invoiceId?: string; createdAt?: string;
  invoice?: { number: string | null; type: DocType; total: string; currency: string; issueDate: string };
}

export interface EtimsDevice {
  id: string; mode: EtimsMode; kraPin: string; branchId: string; deviceSerial: string;
  status: 'NOT_INITIALIZED' | 'ACTIVE'; sdcId: string | null; mrcNo: string | null;
  lastInvoiceNo: number; initializedAt: string | null; hasCmcKey: boolean;
}

export const ETIMS_LABEL: Record<EtimsStatus, string> = {
  NOT_SUBMITTED: 'Not submitted', PENDING: 'Pending', SUBMITTED: 'Accepted', FAILED: 'Failed',
};

export function dateTime(value: string) {
  return new Date(value).toLocaleString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ---- formatting ----------------------------------------------------------

export function money(value: string | number, currency = 'KES') {
  const n = typeof value === 'string' ? Number(value) : value;
  return `${currency} ${n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function date(value: string) {
  return new Date(value).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const DOC_LABEL: Record<DocType, string> = {
  INVOICE: 'Invoice', CREDIT_NOTE: 'Credit note', DEBIT_NOTE: 'Debit note',
};

export const TAX_LABEL: Record<TaxCategory, string> = {
  STANDARD: 'Standard (16%)', ZERO_RATED: 'Zero-rated (0%)', EXEMPT: 'Exempt',
};
