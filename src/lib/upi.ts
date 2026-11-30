/** UPI deep link (NPCI URI format). Only meaningful for INR. */
export function buildUpiLink(p: { upiId: string; name: string; amount: string; note: string }): string {
  const params = [
    `pa=${encodeURIComponent(p.upiId)}`,
    `pn=${encodeURIComponent(p.name)}`,
    `am=${encodeURIComponent(p.amount)}`,
    `cu=INR`,
    `tn=${encodeURIComponent(p.note.slice(0, 50))}`,
  ];
  return `upi://pay?${params.join("&")}`;
}

export function isValidUpiId(value: string): boolean {
  return /^[a-zA-Z0-9.\-_]{2,255}@[a-zA-Z]{2,64}$/.test(value.trim());
}
