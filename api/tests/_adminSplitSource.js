'use strict';
// Screens that were one file and are a folder of modules now, read back as one text in the order the code used to
// stand, for the tests that check them as text: the payment dialog (admin/components/PaymentModal.tsx and
// admin/components/payment-modal/) and the dashboard shell (admin/pages/Dashboard.tsx and admin/pages/dashboard/shell/).
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const PAYMENT_MODAL = [
  'admin/components/payment-modal/paymentDraft.ts',
  'admin/components/payment-modal/PrintReceiptModal.tsx',
  'admin/components/payment-modal/paymentTiles.ts',
  'admin/components/payment-modal/paymentModalTypes.ts',
  'admin/components/payment-modal/PhotoPicker.tsx',
  'admin/components/payment-modal/SubjectSearchPicker.tsx',
  'admin/components/payment-modal/usePaymentModalModel.tsx',
  'admin/components/payment-modal/clientHoldings.ts',
  'admin/components/PaymentModal.tsx',
  'admin/components/payment-modal/PaymentItemSection.tsx',
  'admin/components/payment-modal/PaymentExtrasSection.tsx',
  'admin/components/payment-modal/PaymentPersonSection.tsx',
];

/** The payment dialog's source, every module of it. */
const paymentModalSource = () => PAYMENT_MODAL.map(read).join('\n');

/** The dashboard shell's source: Dashboard.tsx and the modules it was split into. */
function dashboardSource() {
  const dir = path.join(ROOT, 'admin', 'pages', 'dashboard', 'shell');
  const parts = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter(name => /\.tsx?$/.test(name)).sort().map(name => `admin/pages/dashboard/shell/${name}`)
    : [];
  return ['admin/pages/Dashboard.tsx', ...parts].map(read).join('\n');
}

/** «واتساب» (the rep's own WhatsApp): WhatsAppWebTab.tsx and the parts it was split into (whatsapp/web/), as one text. */
function whatsappWebSource() {
  const dir = path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'whatsapp', 'web');
  const parts = fs.readdirSync(dir).filter(name => /\.tsx?$/.test(name)).sort().map(name => `admin/pages/dashboard/tabs/whatsapp/web/${name}`);
  return ['admin/pages/dashboard/tabs/whatsapp/WhatsAppWebTab.tsx', ...parts].map(read).join('\n');
}

/** The admin's API client: lib/mysqlapi.ts (the objects the screens call) and lib/api/ (the transport and one module per domain of mysqlAdmin), as one text. */
function mysqlapiSource() {
  const dir = path.join(ROOT, 'admin', 'lib', 'api');
  const parts = fs.readdirSync(dir).filter(name => /\.ts$/.test(name)).sort().map(name => `admin/lib/api/${name}`);
  return ['admin/lib/mysqlapi.ts', ...parts].map(read).join('\n');
}

/** A screen that is one file and a folder of parts, read back as one text: the file first, then every .ts/.tsx of the folder in name order. */
function folderSource(mainFile, folder) {
  const dir = path.join(ROOT, folder);
  const parts = fs.readdirSync(dir).filter(name => /\.tsx?$/.test(name)).sort().map(name => `${folder}/${name}`);
  return [mainFile, ...parts].map(read).join('\n');
}
const FIN = 'admin/pages/dashboard/tabs/financial';
/** «الخزائن»: BoxesReportPanel.tsx and boxes/. */
const boxesSource = () => folderSource(`${FIN}/BoxesReportPanel.tsx`, `${FIN}/boxes`);
/** «سجل المدفوعات»: PaymentsRegister.tsx and registers/. */
const registerSource = () => folderSource(`${FIN}/PaymentsRegister.tsx`, `${FIN}/registers`);

module.exports = { PAYMENT_MODAL, paymentModalSource, dashboardSource, whatsappWebSource, mysqlapiSource, folderSource, boxesSource, registerSource };
