/** What the app's Customers tab gets from the server (GET /field/search and GET /field/properties/:id). */

/** GET /field/search: `canAddLeads` with Manager in Customers in the app. */
export interface FieldSearch { items: FieldSearchRow[]; canAddLeads?: boolean }

export type FieldLevel = "employee" | "manager" | "admin";

export interface FieldSearchRow {
  propertyId: string;
  address: string;
  customerId: string | null;
  customerName: string;
  inactive: boolean;
  /** Why it's listed with no search typed: "today" for a stop on your day. */
  why?: "today";
  /** Its stop number on today's route (listed in that order). */
  stop?: number;
}

export interface FieldPhone {
  label: string;
  number: string;
  /** Who it belongs to (the customer, or a contact by name). */
  who: string;
  /** Can the company text it? If not, why (opted out, or no agreement to texts). */
  canText: boolean;
  noTextReason?: string | null;
  /** Whether they agreed to texts: the app asks before texting someone who hasn't (older servers leave it out). */
  agreed?: boolean;
}

export interface FieldVisit {
  id: string;
  number: number;
  title: string;
  date: string | null;
  status: string;
  completedAt?: string | null;
  techs: string[];
  services: string[];
  notes?: string | null;
  chemicals: { product: string; amount: string; area?: string | null }[];
  photos: number;
}

export interface FieldProperty {
  level: FieldLevel;
  property: {
    id: string;
    address: string;
    lat: number | null;
    lng: number | null;
    inactive: boolean;
    gateCode: string | null;
    pets: string | null;
    accessNotes: string | null;
    notes: string | null;
    tags: { name: string; color?: string | null }[];
    lawnSqft: number | null;
    hasLawnPicture: boolean;
  };
  customer: { id: string; name: string; prefersCall: boolean } | null;
  /** Numbers to call or text (the customer's own; with Manager, the contacts' too). */
  phones: FieldPhone[];
  techNotes: { id: string; body: string; by: string | null; at: string }[];
  upcoming: FieldVisit[];
  history: FieldVisit[];
  photoCount: number;
  /** Manager and up. */
  contacts?: { name: string; role: string | null; phones: string[]; email: string | null }[];
  packages?: { name: string; status: string; rounds: { name: string; status: string; date: string | null }[] }[];
  /** Its estimates, newest first. */
  estimates?: { id: string; number: number; title: string | null; status: string; totalCents: number; date: string }[];
  /** Admin and up. */
  account?: {
    balanceCents: number;
    prepaidCents: number;
    uninvoicedCents: number;
    invoices: { id: string; number: string; date: string; totalCents: number; balanceCents: number; status: string }[];
    payments: { id: string; date: string; amountCents: number; method: string }[];
  };
}

export const money = (cents: number) => (cents / 100).toLocaleString(undefined, { style: "currency", currency: "USD" });
