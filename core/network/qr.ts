/* Standards-compliant QR Code matrix generator backed by node-qrcode.
   Produces an ISO/IEC 18004 boolean module grid synchronously across versions
   1..40 so VYOM renders crisp, universally scannable phone pairing QR codes
   locally without external network calls. */

import QRCode from "qrcode";

export function generateQrMatrix(text: string): boolean[][] {
  const payload = text.trim() || "/";
  const qr = QRCode.create(payload, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const grid: boolean[][] = [];
  for (let r = 0; r < size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c++) {
      row.push(Boolean(qr.modules.get(r, c)));
    }
    grid.push(row);
  }
  return grid;
}
