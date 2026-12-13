import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import type { Receipt } from "./check";
import { disclaimer, lines, qr } from "./proof";

export async function makePdf(r: Receipt, sample: boolean) {
  const doc = await PDFDocument.create();
  const test = r.network === "devnet";
  doc.setTitle(test ? "Slipcheck • Devnet test only" : "Slipcheck • Solana mainnet comparison");
  const page = doc.addPage([595, 842]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const ink = rgb(0.09, 0.09, 0.21),
    violet = rgb(0.31, 0.22, 0.85),
    grey = rgb(0.32, 0.34, 0.45);
  const put = (text: string, x: number, y: number, size = 11, color = ink, font = bold) =>
    page.drawText(text, { x, y, size, font, color });
  const line = (y: number) =>
    page.drawLine({ start: { x: 42, y }, end: { x: 553, y }, color: rgb(0.84, 0.85, 0.94) });
  const data = lines(r, sample);
  page.drawRectangle({ x: 0, y: 834, width: 595, height: 8, color: violet });
  put("Slipcheck", 42, 778, 26, violet);
  put(sample ? "PUBLIC EXAMPLE" : "PAYMENT COMPARISON", 397, 782, 11);
  line(756);
  put(
    test ? "SOLANA DEVNET   /   TEST ONLY   /   NO MONETARY VALUE" : "SOLANA MAINNET   /   FINALIZED",
    42,
    726,
    10,
    test ? rgb(0.63, 0.25, 0) : grey,
  );
  put(`${data[3][1]} credited`, 42, 685, r.received.length > 14 ? 17 : 24);
  put(data[1][1], 42, 653, 15, r.matched ? rgb(0.02, 0.4, 0.28) : rgb(0.68, 0.24, 0.03));
  page.drawImage(await doc.embedPng(await qr(r.signature, r.network)), {
    x: 436,
    y: 639,
    width: 116,
    height: 116,
  });
  put("Scan for Solscan", 453, 629, 10);
  let y = 606;
  for (const index of [2, 4, 5, 6, 14, 15, 16, 7, 8, 9, 10, 11, 12, 13] as const) {
    const [key, v] = data[index];
    const text = Array.from(v, (c) =>
      c.charCodeAt(0) > 126 || c.charCodeAt(0) < 32
        ? JSON.stringify(c)
            .replace(/^"|"$/g, "")
            .replace(/[^ -~]/gu, (u) => `U+${u.codePointAt(0)?.toString(16)} `)
        : c,
    ).join("");
    line(y);
    put(key, 42, y - 13, 9, grey);
    const rows = text.match(/.{1,79}/g) ?? [];
    for (const [n, row] of rows.entries()) put(row, 42, y - 26 - n * 10, 10, ink, mono);
    y -= (r.reference ? 32 : 35) + Math.max(0, rows.length - 1) * 10;
  }
  if (r.reference) {
    put("Solana Pay reference", 42, y - 10, 9, grey);
    put(r.reference, 42, y - 23, 10, ink, mono);
  }
  put(disclaimer, 42, 24, 10, grey);
  return await doc.save();
}
