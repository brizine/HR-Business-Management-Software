import { describe, expect, it } from "vitest";
import {
  COLUMN_KEYS, DEFAULT_INVOICE_LAYOUT, DETAIL_KEYS, INVOICE_LAYOUT_TAGS, LAYOUT_INK, MAX_TEXT_BLOCKS, PHONE_PAGE_FIELDS, PHONE_TEXT_SCALE, PHONE_TEXT_SIZES, TOTAL_KEYS,
  cleanInvoiceLayout, invoicePageWords, invoicePhoneWords, pageWordAt, invoiceLayoutSchema, labelValueLines, layoutFieldIds, layoutTags, newTextBlock, resolveInvoiceLayout, sameLayout, stubPlan, termsLines,
  totalHideable, unknownLayoutTags, wrapToWidth,
} from "../src/invoiceLayout";

const FIELD = "cf:11111111-2222-3333-4444-555555555555";

describe("invoice layout", () => {
  it("the default is the invoice as it always printed", () => {
    const l = DEFAULT_INVOICE_LAYOUT;
    expect(l.page).toEqual({ accent: LAYOUT_INK, font: "helvetica", size: "normal" });
    expect(l.header.title).toBe("INVOICE");
    expect(l.header.logo).toEqual({ show: true, size: "normal", place: "left" });
    // Terms ride along with the due date and there's no service date until they're turned on.
    expect(l.header.details.map((d) => [d.key, d.label, d.show])).toEqual([
      ["number", "Invoice #", true], ["date", "Date", true], ["due", "Due", true], ["terms", "Terms", false], ["customerNumber", "Customer #", true], ["po", "PO #", true], ["serviceDate", "Service date", false],
    ]);
    expect(l.table.columns.map((c) => [c.key, c.label, c.show])).toEqual([["date", "Service Date", true], ["description", "Description", true], ["qty", "Qty", true], ["price", "Price", true], ["tax", "Tax", true], ["amount", "Amount", true]]);
    expect(l.totals.rows.map((r) => r.key)).toEqual([...TOTAL_KEYS]);
    expect(l.order).toEqual(["lines", "totals", "footer"]);
    // The tear-off line is 3½ inches up, where the paper is perforated.
    expect(l.stub).toMatchObject({ show: true, fromBottom: 3.5, payableLabel: "Make checks payable to", payableTo: "", payOnline: true });
    expect(cleanInvoiceLayout({ stub: { fromBottom: 3.666 } }).stub.fromBottom).toBe(3.67);
    for (const bad of [1, 9, "3.5", null]) expect(cleanInvoiceLayout({ stub: { fromBottom: bad } }).stub.fromBottom).toBe(3.5);
    expect(l.blocks).toEqual([]);
  });

  it("until a layout is published, the footer and payable-to typed in billing settings are used", () => {
    const l = resolveInvoiceLayout(null, { footer: "Thank you!", payableTo: "Sample Lawn LLC" });
    expect(l.footer).toMatchObject({ show: true, text: "Thank you!" });
    expect(l.stub.payableTo).toBe("Sample Lawn LLC");
    // A published layout has its own, even when they're empty.
    const mine = resolveInvoiceLayout({ ...DEFAULT_INVOICE_LAYOUT, footer: { show: true, text: "", align: "left" } }, { footer: "Thank you!", payableTo: "Sample Lawn LLC" });
    expect(mine.footer.text).toBe("");
    expect(mine.stub.payableTo).toBe("");
  });

  it("cleans what's saved: bad choices fall back, words are trimmed, and nothing unknown gets in", () => {
    const l = cleanInvoiceLayout({
      page: { accent: "red; background:url(x)", font: "comic", size: "huge" },
      header: { title: "  STATEMENT   OF  WORK  ", logo: { show: "yes", size: "large", place: "middle" }, amountDue: { show: false, label: "x".repeat(200) }, extra: "<script>" },
      footer: { show: true, text: "  Thanks!  \r\n\r\n  ", align: "justify" },
      junk: { a: 1 },
    });
    expect(l.page).toEqual({ accent: LAYOUT_INK, font: "helvetica", size: "normal" });
    expect(l.header.title).toBe("STATEMENT OF WORK");
    expect(l.header.logo).toEqual({ show: true, size: "large", place: "left" });
    expect(l.header.amountDue).toEqual({ show: false, label: "x".repeat(30) });
    expect(l.footer).toEqual({ show: true, text: "Thanks!", align: "left" });
    expect(l).not.toHaveProperty("junk");
    expect(l.header).not.toHaveProperty("extra");
    // Not a layout at all: the default.
    for (const bad of [null, "nope", 7, [], { page: "x" }]) expect(cleanInvoiceLayout(bad).header.title).toBe("INVOICE");
    expect(cleanInvoiceLayout({ page: { accent: "#AABBCC" } }).page.accent).toBe("#aabbcc");
    expect(invoiceLayoutSchema.parse({ header: { title: "BILL" } }).header.title).toBe("BILL");
  });

  it("keeps every detail, column and total once, in the order chosen, with new ones added", () => {
    const l = cleanInvoiceLayout({
      header: { details: [
        { key: "po", label: "Purchase order", show: true }, { key: "po", label: "again", show: true }, { key: FIELD, label: "Route", show: true },
        { key: "cf:not-a-field", label: "x", show: true }, { key: "number", label: "", show: true }, { key: "made-up", label: "x", show: true },
      ] },
      table: { columns: [{ key: "amount", label: "Total", show: false }, { key: "qty", label: "Hours", show: false }, { key: "description", label: "Service", show: false }] },
      totals: { rows: [{ key: "total", label: "Invoice total", show: false }, { key: "paid", label: "Payments", show: false }, { key: "subtotal", label: "", show: false }] },
    });
    // Their order first, then the ones they never placed. A blank label takes its usual name.
    expect(l.header.details.map((d) => d.key)).toEqual(["po", FIELD, "number", "date", "due", "terms", "customerNumber", "serviceDate"]);
    expect(l.header.details[0].label).toBe("Purchase order");
    expect(l.header.details[2].label).toBe("Invoice #");
    expect(layoutFieldIds(l)).toEqual([FIELD.slice(3)]);
    // Description always leads; it and Amount can't be hidden.
    expect(l.table.columns.map((c) => [c.key, c.label, c.show])).toEqual([["date", "Service Date", true], ["description", "Service", true], ["amount", "Total", true], ["qty", "Hours", false], ["price", "Price", true], ["tax", "Tax", true]]);
    expect(COLUMN_KEYS.every((k) => l.table.columns.some((c) => c.key === k))).toBe(true);
    // Totals stay in their own order; only the subtotal, credit and paid rows can be left off.
    expect(l.totals.rows.map((r) => [r.key, r.label, r.show])).toEqual([
      ["subtotal", "Subtotal", false], ["discount", "Discount", true], ["tax", "", true], ["total", "Invoice total", true], ["credit", "Credit", true], ["paid", "Payments", false], ["due", "Amount due", true],
    ]);
    expect(DETAIL_KEYS.every((k) => l.header.details.some((d) => d.key === k))).toBe(true);
  });

  it("text blocks sit in the order with the fixed sections, each once", () => {
    const a = { ...newTextBlock(), id: "aaaa1111", text: "We guarantee every application." }, b = { ...newTextBlock(), id: "bbbb2222", text: "Spring aeration is booking now.", box: true, align: "center" as const };
    const l = cleanInvoiceLayout({ blocks: [a, b, { ...a, text: "copy" }, { id: "BAD ID", text: "x" }], order: ["text:bbbb2222", "lines", "text:gone", "totals", "lines"] });
    expect(l.blocks.map((x) => x.id)).toEqual(["aaaa1111", "bbbb2222"]);
    // What they placed, then whatever was missing (the footer and the other block).
    expect(l.order).toEqual(["text:bbbb2222", "lines", "totals", "footer", "text:aaaa1111"]);
    const many = cleanInvoiceLayout({ blocks: Array.from({ length: 12 }, (_, i) => ({ ...newTextBlock(), id: `blk${String(i).padStart(5, "0")}` })) });
    expect(many.blocks).toHaveLength(MAX_TEXT_BLOCKS);
    expect(many.order).toHaveLength(3 + MAX_TEXT_BLOCKS);
    expect(newTextBlock().id).toMatch(/^[a-z0-9]{8}$/);
  });

  it("knows which fill-ins a layout uses, and which an invoice can't fill", () => {
    const l = cleanInvoiceLayout({
      footer: { show: true, text: "Thank you {{CUSTOMER_FIRST_NAME}}! Questions? Call {{COMPANY_PHONE}}." },
      blocks: [{ ...newTextBlock(), id: "aaaa1111", text: "Balance on your account: {{CUSTOMER_ACCOUNT_BALANCE}}. {{ESTIMATE_TOTAL}} {{NOT_A_TAG}}" }],
    });
    expect(layoutTags(l).sort()).toEqual(["COMPANY_PHONE", "CUSTOMER_ACCOUNT_BALANCE", "CUSTOMER_FIRST_NAME", "ESTIMATE_TOTAL", "NOT_A_TAG"]);
    expect(unknownLayoutTags(l).sort()).toEqual(["ESTIMATE_TOTAL", "NOT_A_TAG"]);
    // A hidden footer's fill-ins aren't looked up.
    expect(layoutTags({ ...l, footer: { ...l.footer, show: false } })).not.toContain("COMPANY_PHONE");
    const tags = INVOICE_LAYOUT_TAGS.map((t) => t.tag);
    expect(tags).toEqual(expect.arrayContaining(["CUSTOMER_NAME", "INVOICE_NUMBER", "INVOICE_DUE_DATE", "COMPANY_PHONE", "TODAY"]));
    for (const no of ["UNSUBSCRIBE", "ESTIMATE_TOTAL", "EVENT_DATE", "PAYMENT_AMOUNT", "MESSAGE", "CALL_NOTES", "FAILED_PAYMENT_METHOD", "FAILED_PAYMENT_REASON"]) expect(tags).not.toContain(no);
  });

  it("the bottom-of-page footer is off until turned on, and its fill-ins are looked up only while the stub is off", () => {
    expect(DEFAULT_INVOICE_LAYOUT.pageFooter).toEqual({ show: false, text: "", align: "center", size: "small", pages: "every", rule: true, payOnline: false, payOnlineLabel: "Or pay online (card or bank account)", qr: true, qrLabel: "Scan to pay this invoice" });
    expect(cleanInvoiceLayout({ pageFooter: { show: true, text: "  Thanks!  ", align: "sideways", pages: "odd" } }).pageFooter)
      .toEqual({ show: true, text: "Thanks!", align: "center", size: "small", pages: "every", rule: true, payOnline: false, payOnlineLabel: "Or pay online (card or bank account)", qr: true, qrLabel: "Scan to pay this invoice" });
    const l = cleanInvoiceLayout({ stub: { show: false }, pageFooter: { show: true, text: "Questions? Call {{COMPANY_PHONE}}" } });
    expect(layoutTags(l)).toContain("COMPANY_PHONE");
    expect(layoutTags({ ...l, stub: { ...l.stub, show: true } })).not.toContain("COMPANY_PHONE");
    expect(layoutTags({ ...l, pageFooter: { ...l.pageFooter, show: false } })).not.toContain("COMPANY_PHONE");
  });

  it("the bottom footer's pay-online row is off until turned on, worded as the stub's; the first version's wording joins the footer's", () => {
    expect(DEFAULT_INVOICE_LAYOUT.pageFooter).toMatchObject({ payOnline: false, payOnlineLabel: "Or pay online (card or bank account)", qr: true, qrLabel: "Scan to pay this invoice" });
    expect(cleanInvoiceLayout({ pageFooter: { payOnline: "yes", payOnlineLabel: "  Pay   online  " } }).pageFooter).toMatchObject({ payOnline: false, payOnlineLabel: "Pay online" });
    // Saved by the first version (a QR switch and wording of its own beside it).
    const first = cleanInvoiceLayout({ stub: { show: false }, pageFooter: { show: true, text: "Thank you!", qr: true, qrText: "Questions? Call {{COMPANY_PHONE}}" } }).pageFooter;
    expect(first).toMatchObject({ payOnline: true, qr: true, text: "Thank you!\nQuestions? Call {{COMPANY_PHONE}}" });
    expect(first).not.toHaveProperty("qrText");
    expect(cleanInvoiceLayout({ pageFooter: { show: true, qr: false, qrText: "" } }).pageFooter).toMatchObject({ payOnline: false });
  });

  it("the previous balance lines are off until turned on, named as asked; with them on, the invoice's own Total can go", () => {
    expect(DEFAULT_INVOICE_LAYOUT.totals.balance).toEqual({ show: false, place: "top", previousLabel: "Previous Balance", todayLabel: "Today's Amount", totalLabel: "Total Amount Due", payTotal: true });
    const total = (l: ReturnType<typeof cleanInvoiceLayout>) => l.totals.rows.find((r) => r.key === "total")!;
    const hidden = [{ key: "total", label: "Total", show: false }];
    // Off: the Total always shows, whatever was saved.
    expect(total(cleanInvoiceLayout({ totals: { rows: hidden } })).show).toBe(true);
    expect(totalHideable(DEFAULT_INVOICE_LAYOUT, "total")).toBe(false);
    // On, at the top right: the totals underneath are the invoice's own, so its Total stays.
    expect(total(cleanInvoiceLayout({ totals: { rows: hidden, balance: { show: true } } })).show).toBe(true);
    expect(cleanInvoiceLayout({ totals: { balance: { show: true, place: "sideways" } } }).totals.balance.place).toBe("top");
    // On, under the totals: it can be left off, since Today's Amount says what the invoice comes to.
    const on = cleanInvoiceLayout({ totals: { rows: hidden, balance: { show: true, place: "totals", previousLabel: "  Balance forward ", todayLabel: "", payTotal: false } } });
    expect(total(on).show).toBe(false);
    expect(totalHideable(on, "total")).toBe(true);
    expect(totalHideable(on, "due")).toBe(false);
    // A blank label takes its usual name.
    expect(on.totals.balance).toEqual({ show: true, place: "totals", previousLabel: "Balance forward", todayLabel: "Today's Amount", totalLabel: "Total Amount Due", payTotal: false });
  });

  it("tells whether two layouts print the same", () => {
    expect(sameLayout(DEFAULT_INVOICE_LAYOUT, {})).toBe(true);
    expect(sameLayout(DEFAULT_INVOICE_LAYOUT, { header: { title: "INVOICE " } })).toBe(true);
    expect(sameLayout(DEFAULT_INVOICE_LAYOUT, { header: { title: "BILL" } })).toBe(false);
  });
});

describe("details that never get cut short", () => {
  const chars = (t: string) => t.length; // one unit per letter, so the room is counted in letters

  it("wraps between words, and breaks a word only when it alone is wider than the room", () => {
    expect(wrapToWidth("Pay within 30 days", 20, chars)).toEqual(["Pay within 30 days"]);
    expect(wrapToWidth("Pay within 30 days", 10, chars)).toEqual(["Pay within", "30 days"]);
    expect(wrapToWidth("Supercalifragilistic due", 8, chars)).toEqual(["Supercal", "ifragili", "stic due"]);
    expect(wrapToWidth("  Net   30 ", 10, chars)).toEqual(["Net 30"]);
  });

  it("keeps the terms beside the due date when they fit, and puts them under it when they don't", () => {
    expect(termsLines("12/20/2026", "Net 30", 30, chars)).toEqual(["12/20/2026 (Net 30)"]);
    expect(termsLines("12/20/2026", "Pay within 30 days", 16, chars)).toEqual(["12/20/2026", "(Pay within 30", "days)"]);
    // On their own line: wrapped, nothing dropped.
    expect(termsLines(null, "Pay all within 30 days of the date", 16, chars)).toEqual(["Pay all within", "30 days of the", "date"]);
    for (const line of termsLines("12/20/2026", "Pay all within 30 days of the date", 12, chars)) expect(line.length).toBeLessThanOrEqual(12);
  });
});

describe("the payment stub never cuts anything short", () => {
  const chars = (t: string) => t.length;

  it("keeps a label and value on one line when they fit, and wraps the longer one when they don't", () => {
    expect(labelValueLines("Customer", "Jo Lee", 30, chars, chars, 2)).toEqual({ label: ["Customer"], value: ["Jo Lee"] });
    // A long value wraps in the room the label leaves.
    expect(labelValueLines("Customer", "Bartholomew Montgomery Trust", 24, chars, chars, 2)).toEqual({ label: ["Customer"], value: ["Bartholomew", "Montgomery", "Trust"] });
    // A long label wraps beside a short value.
    expect(labelValueLines("Account holder number", "1102", 16, chars, chars, 2)).toEqual({ label: ["Account", "holder", "number"], value: ["1102"] });
    // Both long: half each.
    const both = labelValueLines("Account holder name", "Bartholomew Montgomery", 22, chars, chars, 2);
    for (const line of [...both.label, ...both.value]) expect(line.length).toBeLessThanOrEqual(10);
  });

  const page = { W: 612, H: 792, L: 36, R: 576, IN: 72, st: 540 };
  const input = (over: Partial<Parameters<typeof stubPlan>[0]> = {}): Parameters<typeof stubPlan>[0] => ({
    stub: DEFAULT_INVOICE_LAYOUT.stub, payableTo: "Green Acres", companyName: "Green Acres", companyLines: ["1 Main St", "Norman, OK 73069"],
    payOnline: "pay.example.com", payUrl: "https://pay.example.com/x", toPayCents: 6000,
    rows: [{ label: "Customer", value: "Jo Lee" }, { label: "Amount due", value: "$60.00", strong: true }], page, ...over,
  });
  const width = (t: string, size: number) => t.length * size * 0.5;
  const texts = (ops: ReturnType<typeof stubPlan>) => ops.flatMap((o) => (o.kind === "text" ? [o] : []));

  it("lays a long payable-to name and a long customer name out in their own columns, moving what's under them down", () => {
    const short = stubPlan(input(), width);
    const long = stubPlan(input({ payableTo: "Green Acres Lawn and Pest Control Services of Central Oklahoma LLC", rows: [{ label: "Customer", value: "Bartholomew and Genevieve Montgomery-Fitzwilliam Family Trust" }, { label: "Amount due", value: "$60.00", strong: true }] }), width);
    const t = texts(long);
    // Left column: every line ends by the middle of the page.
    for (const o of t.filter((o) => !o.right && !o.center && o.x < page.W / 2)) expect(o.x + width(o.text, o.size)).toBeLessThanOrEqual(page.W / 2);
    // Right column: values right-aligned, clear of the label.
    const label = t.find((o) => o.text === "Customer")!;
    for (const o of t.filter((o) => o.right && o.size === 10)) expect(o.x - width(o.text, o.size)).toBeGreaterThan(label.x + width("Customer", 9));
    expect(t.filter((o) => o.right && o.size === 10).map((o) => o.text).join(" ")).toBe("Bartholomew and Genevieve Montgomery-Fitzwilliam Family Trust");
    // What's under them moved down.
    const at = (ops: ReturnType<typeof stubPlan>, text: string) => texts(ops).find((o) => o.text === text)!.y;
    expect(at(long, "Amount due")).toBeGreaterThan(at(short, "Amount due"));
    expect(at(long, DEFAULT_INVOICE_LAYOUT.stub.mailLabel)).toBeGreaterThan(at(short, DEFAULT_INVOICE_LAYOUT.stub.mailLabel));
  });

  it("starts the amount-enclosed line after its label, however long the label is", () => {
    const ops = stubPlan(input({ stub: { ...DEFAULT_INVOICE_LAYOUT.stub, enclosedLabel: "Amount you are sending with this stub" } }), width);
    const label = texts(ops).filter((o) => o.text && "Amount you are sending with this stub".includes(o.text) && o.size === 9);
    const rule = ops.find((o) => o.kind === "rule")!;
    expect(rule.kind === "rule" && rule.x1).toBeGreaterThan(Math.max(...label.map((o) => o.x + width(o.text, 9))));
    expect(rule.kind === "rule" && rule.x2 - rule.x1).toBeGreaterThanOrEqual(60);
  });
});

describe("the online invoice page on a phone (the layout editor's Mobile view)", () => {
  it("keeps only the page's own words and switches, each the right kind; blank words go back to the computer's", () => {
    const l = cleanInvoiceLayout({ m: { title: "  Bill   to pay ", "pdf.show": false, "notes.align": "center", "totals.due.label": "Due now", hideOn: "mobile", bogus: "x", "service.show": "no", "notes.align2": "left", date: "", "notes.label": "", "totals.tax.label": "", pay: "x".repeat(50) } });
    expect(l.m).toEqual({ title: "Bill to pay", "pdf.show": false, "notes.align": "center", "totals.due.label": "Due now", "notes.label": "", "totals.tax.label": "", pay: "x".repeat(30) });
    expect(cleanInvoiceLayout({ m: { bogus: 1 } }).m).toBeUndefined();
    expect(cleanInvoiceLayout({ m: "nonsense" }).m).toBeUndefined();
    expect(DEFAULT_INVOICE_LAYOUT.m).toBeUndefined();
    expect(JSON.stringify(DEFAULT_INVOICE_LAYOUT)).not.toContain('"m"');
  });

  it("phones get the computer's words with the Mobile view's own over them; none set, there are none", () => {
    expect(invoicePhoneWords(DEFAULT_INVOICE_LAYOUT)).toBeNull();
    const l = cleanInvoiceLayout({ header: { title: "STATEMENT OF WORK" }, m: { title: "Bill", "pdf.show": false, "totals.due.label": "Due now", "notes.align": "right" } });
    const computer = invoicePageWords(l), phone = invoicePhoneWords(l)!;
    expect(computer.title).toBe("Statement of work");
    expect(phone.title).toBe("Bill");
    expect(phone.pdf).toEqual({ show: false, label: "Download PDF" });
    expect(phone.totals.due).toEqual({ show: true, label: "Due now" });
    expect(phone.notes.align).toBe("right");
    // Everything else is the computer's, and the computer's is untouched.
    expect({ ...phone, title: computer.title, pdf: computer.pdf, totals: computer.totals, notes: computer.notes }).toEqual(computer);
    expect(computer.pdf.show).toBe(true);
    expect(pageWordAt(phone, "totals.due.label")).toBe("Due now");
    expect(pageWordAt(phone, "pdf.show")).toBe(false);
    expect(pageWordAt(phone, "nope.nothing")).toBeUndefined();
    // A phone-only change is a change to the layout; the PDF's parts are the same.
    expect(sameLayout(l, { ...l, m: undefined })).toBe(false);
    expect({ ...l, m: undefined }).toEqual({ ...cleanInvoiceLayout({ header: { title: "STATEMENT OF WORK" } }), m: undefined });
  });

  it("every phone field is a word, a switch or an alignment the page has", () => {
    const words = invoicePageWords(DEFAULT_INVOICE_LAYOUT);
    for (const f of PHONE_PAGE_FIELDS) {
      const v = pageWordAt(words, f.key);
      expect(typeof v, f.key).toBe(f.kind === "flag" ? "boolean" : "string");
    }
    expect(PHONE_PAGE_FIELDS.filter((f) => f.key.startsWith("totals.")).length).toBe(TOTAL_KEYS.length * 2);
  });
});

describe("the online invoice page's own colors and text size on a phone", () => {
  it("keeps only real colors and sizes; a computer always has the portal's own", () => {
    const l = cleanInvoiceLayout({ m: { "look.amount": " #AA3300 ", "look.button": "red", "look.text": "#12345", "look.card": "#ffffff", "look.size": "larger", "look.font": "Comic" } });
    expect(l.m).toEqual({ "look.amount": "#aa3300", "look.card": "#ffffff", "look.size": "larger" });
    expect(cleanInvoiceLayout({ m: { "look.size": "huge" } }).m).toBeUndefined();
    expect(invoicePageWords(l).look).toEqual({ amount: "", button: "", text: "", card: "", size: "normal" });
    expect(invoicePhoneWords(l)!.look).toEqual({ amount: "#aa3300", button: "", text: "", card: "#ffffff", size: "larger" });
    expect(PHONE_TEXT_SIZES.map((s) => PHONE_TEXT_SCALE[s])).toEqual([0.9, 1, 1.12, 1.25]);
  });
});
