import QRCode from "qrcode";
import { rgb, type PDFPage } from "pdf-lib";

/**
 * A QR code drawn straight onto a PDF page (black squares, no picture file): `size` points wide with its top-left
 * corner at (x, yTop), yTop measured from the top of the page like the rest of Crewdesk's PDFs. A phone's camera
 * opens the address it holds. The white edge a scanner needs is left inside `size`.
 */
export function drawQr(page: PDFPage, value: string, x: number, yTop: number, size: number) {
  const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
  const n = qr.modules.size, quiet = 2;
  const cell = size / (n + quiet * 2);
  const pageH = page.getHeight();
  const black = rgb(0, 0, 0);
  for (let r = 0; r < n; r++) {
    // One rectangle for each run of dark squares along the row.
    let c = 0;
    while (c < n) {
      if (!qr.modules.data[r * n + c]) { c++; continue; }
      let end = c;
      while (end + 1 < n && qr.modules.data[r * n + end + 1]) end++;
      page.drawRectangle({ x: x + (quiet + c) * cell, y: pageH - yTop - (quiet + r + 1) * cell, width: (end - c + 1) * cell + 0.05, height: cell + 0.05, color: black });
      c = end + 1;
    }
  }
}
