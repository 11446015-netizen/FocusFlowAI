import qrcode from "qrcode-generator";

// Inline SVG, so the share dialog needs no image service.
export function courseQR(text) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  return code.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
}
