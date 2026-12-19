/**
 * Prints a /print/... page in a hidden iframe so the main screen never navigates away.
 * The print page calls window.print() itself when its data is loaded.
 * Tip: start the browser with --kiosk-printing to print receipts without the print dialog.
 */
export function printPage(path: string) {
  document.querySelectorAll('iframe[data-print]').forEach((f) => f.remove());
  const f = document.createElement('iframe');
  f.dataset.print = '1';
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  f.src = path + (path.includes('?') ? '&' : '?') + 'autoprint=1';
  document.body.appendChild(f);
  setTimeout(() => f.remove(), 120_000);
}

export const printReceipt = (saleId: number) => printPage(`/print/receipt/${saleId}`);

export interface LabelJob {
  items: { sku: string; barcode: string; name: string; variant: string; price: number; qty: number }[];
  layout: 'sheet' | 'roll';
}
export function printLabels(job: LabelJob) {
  localStorage.setItem('pos_label_job', JSON.stringify(job));
  printPage('/print/labels');
}
