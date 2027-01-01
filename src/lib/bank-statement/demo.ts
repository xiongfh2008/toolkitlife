import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

/**
 * Builds a synthetic two-page sample statement PDF entirely in memory.
 * Used by the "Try sample" button and by the automated tests.
 * Contains no real account or customer data.
 */
export const DEMO_STATEMENT_FILENAME = "sample-bank-statement.pdf";

const PAGE_W = 612;
const PAGE_H = 792;
const LEFT = 40;
const DESC_X = 120;
const DEBIT_RIGHT = 384;
const CREDIT_RIGHT = 468;
const BALANCE_RIGHT = 552;

interface DemoEntry {
  date: string;
  desc: string;
  cont?: string;
  debit?: number;
  credit?: number;
}

const ENTRIES: DemoEntry[] = [
  { date: "01/03/2024", desc: "Grocery Mart", debit: 54.2 },
  { date: "01/05/2024", desc: "Payroll Deposit - Northwind LLC", credit: 1850.0 },
  { date: "01/09/2024", desc: "Electric Utility - Auto-Pay", cont: "Account 4471-0092", debit: 132.4 },
  { date: "01/11/2024", desc: "Coffee Shop", debit: 4.75 },
  { date: "01/12/2024", desc: "Book Store", debit: 18.99 },
  { date: "01/15/2024", desc: "Gym Membership", debit: 39.0 },
  { date: "01/16/2024", desc: "Transfer to Savings", debit: 500.0 },
  { date: "01/17/2024", desc: "Hardware Store", debit: 27.45 },
  { date: "01/18/2024", desc: "Refund - Online Purchase", credit: 24.99 },
  { date: "01/19/2024", desc: "Restaurant - Luna", debit: 46.3 },
  { date: "01/20/2024", desc: "Gas Station", debit: 41.3 },
  { date: "01/21/2024", desc: "Streaming Service", debit: 14.99 },
  { date: "01/22/2024", desc: "Online Transfer - Utility Refund", credit: 65.0 },
  { date: "01/23/2024", desc: "Parking Garage", debit: 12.5 },
  { date: "01/24/2024", desc: "Pharmacy", debit: 23.1 },
  { date: "01/25/2024", desc: "Bakery", debit: 8.4 },
  { date: "01/26/2024", desc: "Monthly Account Fee", debit: 12.0 },
  { date: "01/27/2024", desc: "Mobile Phone Bill", debit: 55.0 },
  { date: "01/28/2024", desc: "Book Store", debit: 21.75 },
  { date: "01/29/2024", desc: "ATM Withdrawal", debit: 100.0 },
  { date: "01/30/2024", desc: "Grocery Mart", debit: 62.35 },
  { date: "01/31/2024", desc: "Interest Payment", credit: 1.23 },
  { date: "01/04/2024", desc: "Bank Transfer In", credit: 200.0 },
  { date: "01/06/2024", desc: "Dinner - Harbor Cafe", debit: 62.4 },
  { date: "01/07/2024", desc: "Online Shopping", debit: 89.9 },
  { date: "01/08/2024", desc: "Insurance Premium", debit: 145.0 },
  { date: "01/10/2024", desc: "Cinema Tickets", debit: 28.0 },
  { date: "01/11/2024", desc: "Uber Ride", debit: 17.35 },
  { date: "01/13/2024", desc: "Farmers Market", debit: 33.2 },
  { date: "01/14/2024", desc: "Home Improvement", debit: 76.8 },
  { date: "01/16/2024", desc: "Interest Adjustment", credit: 3.75 },
  { date: "01/18/2024", desc: "Dry Cleaning", debit: 19.5 },
  { date: "01/19/2024", desc: "Dentist", debit: 120.0 },
  { date: "01/21/2024", desc: "Pet Supplies", debit: 42.15 },
  { date: "01/23/2024", desc: "Music Subscription", debit: 10.99 },
  { date: "01/27/2024", desc: "Charity Donation", debit: 25.0 },
];

function fmtMoney(n: number): string {
  const neg = n < 0;
  const abs = Math.abs(n).toFixed(2);
  const [intPart, dec] = abs.split(".");
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${withCommas}.${dec}`;
}

export async function buildSampleStatementPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Sample Bank Statement");
  doc.setProducer("ToolkitLife demo generator");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const black = rgb(0, 0, 0);
  const grey = rgb(0.35, 0.35, 0.35);

  const drawRight = (
    page: ReturnType<typeof doc.addPage>,
    text: string,
    right: number,
    y: number,
    size: number,
    f = font,
  ) => {
    const w = f.widthOfTextAtSize(text, size);
    page.drawText(text, { x: right - w, y, size, font: f, color: black });
  };

  const addPage = () => {
    const page = doc.addPage([PAGE_W, PAGE_H]);
    page.drawText("NORTHWIND COMMUNITY BANK", { x: LEFT, y: 748, size: 13, font: bold, color: black });
    page.drawText("Sample Statement - Checking Account", { x: LEFT, y: 732, size: 9, font, color: grey });
    page.drawText("Statement Period: 01/01/2024 - 01/31/2024", { x: LEFT, y: 719, size: 9, font, color: grey });
    page.drawText("Date", { x: LEFT, y: 692, size: 9, font: bold, color: black });
    page.drawText("Description", { x: DESC_X, y: 692, size: 9, font: bold, color: black });
    drawRight(page, "Debit", DEBIT_RIGHT, 692, 9, bold);
    drawRight(page, "Credit", CREDIT_RIGHT, 692, 9, bold);
    drawRight(page, "Balance", BALANCE_RIGHT, 692, 9, bold);
    page.drawLine({
      start: { x: LEFT, y: 686 },
      end: { x: BALANCE_RIGHT, y: 686 },
      thickness: 0.6,
      color: grey,
    });
    return page;
  };

  let page = addPage();
  let y = 668;
  const opening = 2450.0;
  let balance = opening;

  page.drawText("Opening Balance", { x: DESC_X, y, size: 10, font, color: black });
  drawRight(page, fmtMoney(balance), BALANCE_RIGHT, y, 10);
  y -= 20;

  const lineGap = 17;
  const contGap = 13;
  const bottomLimit = 72;

  for (const entry of ENTRIES) {
    const lines = entry.cont ? 2 : 1;
    const needed = lines * lineGap;
    if (y - needed < bottomLimit) {
      page = addPage();
      y = 668;
    }
    if (entry.debit !== undefined) balance -= entry.debit;
    if (entry.credit !== undefined) balance += entry.credit;
    page.drawText(entry.date, { x: LEFT, y, size: 10, font, color: black });
    page.drawText(entry.desc, { x: DESC_X, y, size: 10, font, color: black });
    if (entry.debit !== undefined) drawRight(page, fmtMoney(entry.debit), DEBIT_RIGHT, y, 10);
    if (entry.credit !== undefined) drawRight(page, fmtMoney(entry.credit), CREDIT_RIGHT, y, 10);
    drawRight(page, fmtMoney(balance), BALANCE_RIGHT, y, 10);
    y -= lineGap;
    if (entry.cont) {
      page.drawText(entry.cont, { x: DESC_X, y, size: 10, font, color: black });
      y -= contGap;
    }
  }

  y -= 4;
  page.drawText("Closing Balance", { x: DESC_X, y, size: 10, font: bold, color: black });
  drawRight(page, fmtMoney(balance), BALANCE_RIGHT, y, 10, bold);

  const pages = doc.getPages();
  pages.forEach((p, idx) => {
    const label = `Page ${idx + 1} of ${pages.length}`;
    const w = font.widthOfTextAtSize(label, 8);
    p.drawText(label, { x: (PAGE_W - w) / 2, y: 34, size: 8, font, color: grey });
    p.drawText(
      "Sample document generated for demonstration only. Not a real bank statement.",
      { x: LEFT, y: 22, size: 7, font, color: grey },
    );
  });

  return doc.save();
}
