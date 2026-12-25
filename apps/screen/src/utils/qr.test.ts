import { qrMatrix } from "./qr.ts";

// Reference rows from the `qrcode` package (level L, mask 0), encoded in base 36.
const EXPECTED = "8tbpmn 4io0g1 6gxvfh 6gmg65 6glqvx 4im69t 8tz2pr qn7k 8b2wn8 6uf8tl 3ax4af 3imzu2 4j6mi3 1frfxp t25fn 3rfa8q 1ckxtv 23zobp 5dhrbf 2il2wa 5mzn5c pafr 8u97bv 4j6h3s 6h7zso 6goqe3 6gznod 4j6a2y 8u64ej";

const rows = qrMatrix("http://192.168.1.42:3000/phone/?code=ABCD")!
  .map((row) => parseInt(row.map(Number).join(""), 2).toString(36))
  .join(" ");
if (rows !== EXPECTED) throw new Error("The QR code does not match the reference");
if (qrMatrix("a".repeat(134))?.length !== 41 || qrMatrix("a".repeat(135))) {
  throw new Error("Version 6 must hold 134 bytes, no more");
}
