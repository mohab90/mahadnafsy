// «فريق وتقارير الدقي / التجمع» (17 Nov 2026): the answers the page reads, and the addresses it asks them from, apart from the screen that draws them.
export type Report = {
  from: string; to: string;
  expectedCollection: { amount: number; instalments: number };
  actualCollection: { amount: number; payments: number };
  lateCollection: { clients: number; amountDue: number; overdueInstalments: number; overdueInstalmentsAmount: number };
  rotation: { clients: number; rotated: number; ratePercent: number };
  certificates: { count: number; amount: number };
};
export type LateClient = { subscriberId: string; name: string; phone: string; roundCode: string; course: string; lecturesSinceLastPayment: number; amountDue: number; lastPaymentDate: string | null };
export type LateReply = { count: number; amountDue: number; clients: LateClient[] };

const base = (branchKey: string) => `branch=${encodeURIComponent(branchKey)}`;
export const reportUrl = (branchKey: string, from: string, to: string) => `/admin/dokki/reports?${base(branchKey)}&period=custom&from=${from}&to=${to}`;
export const lateUrl = (branchKey: string) => `/admin/dokki/late-collection?${base(branchKey)}`;

/** The row key of a late client: one client can be late in two rounds. */
export const lateKey = (client: Pick<LateClient, 'subscriberId' | 'roundCode'>) => `${client.subscriberId}:${client.roundCode}`;
