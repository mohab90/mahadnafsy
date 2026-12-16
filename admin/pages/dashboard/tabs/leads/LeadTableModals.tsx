import React from 'react';
import { cairoDateOnly, cairoDateTime, cairoDateTimeInput } from '../../../../../shared/cairoDate';
import { WhyDisabled } from '../../../../components/WhyDisabled';
import { Modal } from '../../../../../shared/ui/Modal';
import { Phone } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { Bundle, LeadItem, LeadStatus } from '../../../../types';
import { toDialable } from '../../../../../shared/links/whatsappLink';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { communicationsNewestFirst } from '../leadUtils';
import { phoneShown } from '../../../../../shared/phoneDisplay';


export type LeadContactDraft = { type: 'call' | 'whatsapp' | 'email' | 'meeting' | 'note'; date: string; notes: string; outcome: string; nextFollowUp: string; newStatus: LeadStatus | ''; lostReason: string };

/** The lead table's three windows: log a contact, the contact history, the WhatsApp templates (they were 290 lines under the 840-line table). */
export function LeadTableModals({
  contactRow, setContactRow, contactDraft, setContactDraft, handleSaveContact, historyRow, setHistoryRow, openHistory, waMenuRow, setWaMenuRow, canDelete, canManageLeads, courses, bundles, reloadLeads,
}: {
  contactRow: LeadItem | null;
  setContactRow: (row: LeadItem | null) => void;
  contactDraft: LeadContactDraft;
  setContactDraft: React.Dispatch<React.SetStateAction<LeadContactDraft>>;
  handleSaveContact: () => void | Promise<void>;
  historyRow: LeadItem | null;
  setHistoryRow: React.Dispatch<React.SetStateAction<LeadItem | null>>;
  openHistory: (row: LeadItem) => void | Promise<void>;
  waMenuRow: LeadItem | null;
  setWaMenuRow: (row: LeadItem | null) => void;
  canDelete: boolean;
  canManageLeads: boolean;
  courses: { id: string; title: string; price?: { EGP: number } }[];
  bundles: Bundle[];
  reloadLeads: () => Promise<void> | void;
}) {
  // Why «حفظ التواصل» is off, said under the button (16 Nov report, suggestion 9).
  const contactBlock = !contactDraft.notes.trim() ? 'اكتب حصل إيه في التواصل'
    : contactDraft.newStatus === 'interested' && !contactDraft.nextFollowUp ? 'حدد موعد التواصل القادم — مطلوب لما الحالة «مهتم»' : '';
  return (
    <>
    {/* ── Contact log modal ── */}
    {contactRow && (
  <Modal
    open
    onClose={() => setContactRow(null)}
    title="تسجيل تواصل"
    size="sm"
  >
          <div className="space-y-3">
            {/* Status selector */}
            <div>
              <label className="text-xs font-bold text-gray-700 mb-1.5 block">نتيجة التواصل (الحالة الجديدة)</label>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { value: 'interested_booking',   label: '✅ مهتم بالحجز',             color: 'border-green-400 bg-green-100 text-green-800' },
                  { value: 'interested_followup',  label: '📅 مهتم ومتابعة',            color: 'border-teal-300 bg-teal-50 text-teal-700' },
                  { value: 'postpone_month',       label: '⏳ هيأجل أكتر من شهر',      color: 'border-yellow-300 bg-yellow-50 text-yellow-800' },
                  { value: 'not_interested',       label: '❌ مش مهتم',                 color: 'border-red-300 bg-red-50 text-red-600' },
                  { value: 'no_answer_wa',         label: '🔇 لا يرد وبعتله واتس',      color: 'border-slate-300 bg-slate-50 text-slate-600' },
                  { value: 'no_answer_nowa',       label: '🔕 لا يرد ومفيش واتس',       color: 'border-gray-300 bg-gray-50 text-gray-600' },
                  { value: 'wrong_number',         label: '⛔ الرقم غلط/مقفول دائماً', color: 'border-orange-300 bg-orange-50 text-orange-700' },
                  { value: 'with_colleague',       label: '🤝 مع زميل آخر',             color: 'border-purple-300 bg-purple-50 text-purple-700' },
                  { value: 'not_interested_hidden',label: '🙈 مش مهتم ومخفي',          color: 'border-red-400 bg-red-100 text-red-800' },
                  { value: 'other',                label: '📌 أخرى',                    color: 'border-gray-300 bg-gray-50 text-gray-500' },
                ] as const).map(opt => (
                  <button key={opt.value} type="button"
                    onClick={() => setContactDraft(d => ({ ...d, newStatus: d.newStatus === opt.value ? '' : opt.value }))}
                    className={`py-1.5 rounded-xl text-[11px] font-bold border-2 transition-all text-right px-2 ${contactDraft.newStatus === opt.value ? opt.color + ' ring-2 ring-offset-1 ring-current' : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'}`}>
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            {/* ── Lost Reason (appears when not_interested / not_interested_hidden / lost) ── */}
            {/* lead-status-subset: the outcomes that need a reason — the ones where the lead said no */}
            {['not_interested', 'not_interested_hidden', 'lost'].includes(contactDraft.newStatus) && (
              <div>
                <label className="text-xs font-bold text-red-700 mb-1 block">سبب عدم الاهتمام / الخسارة *</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { value: 'السعر مرتفع',               icon: '💰' },
                    { value: 'اختار منافس',                icon: '🏁' },
                    { value: 'مش وقته الآن',              icon: '⏰' },
                    { value: 'ظروف مالية',                 icon: '💸' },
                    { value: 'لم يرد على التواصل',         icon: '📵' },
                    { value: 'أخرى',                       icon: '📌' },
                  ].map(opt => (
                    <button key={opt.value} type="button"
                      onClick={() => setContactDraft(d => ({ ...d, lostReason: d.lostReason === opt.value ? '' : opt.value }))}
                      className={`py-1.5 rounded-xl text-[11px] font-bold border-2 transition-all text-right px-2 ${
                        contactDraft.lostReason === opt.value
                          ? 'border-red-400 bg-red-100 text-red-800 ring-2 ring-offset-1 ring-red-400'
                          : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
                      }`}>
                      {opt.icon} {opt.value}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <select value={contactDraft.type} onChange={(e) => setContactDraft({...contactDraft, type: e.target.value as typeof contactDraft.type})}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm">
                <option value="call">اتصال هاتفي</option>
                <option value="whatsapp">واتس أب</option>
                <option value="email">بريد إلكتروني</option>
                <option value="meeting">لقاء شخصي</option>
                <option value="note">ملاحظة</option>
              </select>
              <input type="datetime-local" value={contactDraft.date} onChange={(e) => setContactDraft({...contactDraft, date: e.target.value})}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm" />
            </div>
            <textarea rows={3} value={contactDraft.notes} onChange={(e) => setContactDraft({...contactDraft, notes: e.target.value})}
              placeholder="ماذا حصل في هذا التواصل؟ *"
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm" />
            <div>
              <label className={`text-xs mb-1 block font-medium ${
                contactDraft.newStatus === 'interested' && !contactDraft.nextFollowUp ? 'text-red-600' : 'text-gray-500'
              }`}>
                موعد التواصل القادم
                {contactDraft.newStatus === 'interested' && !contactDraft.nextFollowUp && (
                  <span className="mr-1 text-red-500">⚠️ مطلوب عند التحديد كمهتم</span>
                )}
              </label>
              <input type="date" min={cairoDateOnly()} value={contactDraft.nextFollowUp} onChange={(e) => setContactDraft({...contactDraft, nextFollowUp: e.target.value})}
                className={`w-full border rounded-lg px-3 py-2 text-sm ${
                  contactDraft.newStatus === 'interested' && !contactDraft.nextFollowUp
                    ? 'border-red-400 bg-red-50 focus:border-red-500'
                    : 'border-gray-200'
                }`} />
            </div>
            <WhyDisabled reason={contactBlock} />
            <div className="flex gap-2 pt-1">
              <button
                onClick={handleSaveContact}
                disabled={!!contactBlock}
                className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 disabled:opacity-50"
                title={contactBlock || undefined}
              >
                حفظ التواصل
              </button>
              <button onClick={() => setContactRow(null)} className="flex-1 py-2.5 bg-gray-200 text-gray-700 rounded-xl text-sm hover:bg-gray-300">إلغاء</button>
            </div>
          </div>
  </Modal>
    )}

    {/* ── Contact History modal ── */}
    {historyRow && (() => {
      // Use the live version of the lead from rows to always show fresh data
      const liveHistoryRow = historyRow;
      const typeMeta: Record<string, { label: string; icon: string; color: string }> = {
        call: { label: 'اتصال هاتفي', icon: '📞', color: 'bg-blue-50 border-blue-200 text-blue-700' },
        whatsapp: { label: 'واتس أب', icon: '💬', color: 'bg-green-50 border-green-200 text-green-700' },
        email: { label: 'بريد إلكتروني', icon: '📧', color: 'bg-purple-50 border-purple-200 text-purple-700' },
        meeting: { label: 'لقاء شخصي', icon: '🤝', color: 'bg-orange-50 border-orange-200 text-orange-700' },
        note: { label: 'ملاحظة', icon: '📝', color: 'bg-gray-50 border-gray-200 text-gray-700' },
      };
      return (
  <Modal
    open
    onClose={() => setHistoryRow(null)}
    title="تاريخ التواصل"
    subtitle={liveHistoryRow.name}
  >
            {(liveHistoryRow.communications || []).length === 0 ? (
              <p className="text-gray-400 text-sm text-center py-8">لا توجد سجلات تواصل بعد</p>
            ) : (
              <div className="space-y-3 max-h-[420px] overflow-y-auto pl-1">
                {communicationsNewestFirst(liveHistoryRow.communications).map(c => {
                  const meta = typeMeta[c.type] || { label: c.type, icon: '📌', color: 'bg-gray-50 border-gray-200 text-gray-700' };
                  return (
                    <div key={c.id} className={`border rounded-xl p-3 ${meta.color}`}>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-bold">{meta.icon} {meta.label}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-gray-400">{cairoDateTime(c.date)}</span>
                          {canManageLeads && canDelete && <button
                            onClick={async () => {
                              if (!await confirmDialog('حذف سجل التواصل؟ سيظل حدث الحذف ظاهرًا في سجل التدقيق.')) return;
                              try {
                                await mysqlAdmin.deleteLeadInteraction(liveHistoryRow.id, c.id);
                                await reloadLeads();
                                await openHistory(liveHistoryRow);
                              } catch (error) {
                                window.dispatchEvent(new CustomEvent('site-persist-error', {
                                  detail: {
                                    field: 'lead-interaction',
                                    name: error instanceof Error ? error.message : c.id,
                                  },
                                }));
                              }
                            }}
                            className="text-red-400 hover:text-red-600 hover:bg-red-50 rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold transition"
                            title="حذف هذا التواصل"
                          >✕</button>}
                        </div>
                      </div>
                      <p className="text-sm text-gray-700 leading-relaxed">{c.notes}</p>
                      {c.outcome && <p className="text-[11px] text-gray-500 mt-1 border-t border-current/20 pt-1">النتيجة: {c.outcome}</p>}
                      {c.nextFollowUp && <p className="text-[11px] text-amber-600 font-medium mt-0.5">📅 متابعة: {c.nextFollowUp}</p>}
                    </div>
                  );
                })}
              </div>
            )}
            <div className="mt-4 flex gap-2">
              {canManageLeads && <button onClick={() => { setContactRow(liveHistoryRow); setHistoryRow(null); setContactDraft({ type: 'call', date: cairoDateTimeInput(), notes: '', outcome: '', nextFollowUp: '', newStatus: '', lostReason: '' }); }}
                className="flex-1 py-2 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700">
                <Phone size={13} className="inline ml-1" />إضافة تواصل جديد
              </button>}
              <button onClick={() => setHistoryRow(null)} className="flex-1 py-2 bg-gray-200 text-gray-700 rounded-xl text-sm hover:bg-gray-300">إغلاق</button>
            </div>
  </Modal>
      );
    })()}

    {/* ── WhatsApp Templates modal ── */}
    {waMenuRow && (() => {
      const waCourseIds = [...new Set([...(waMenuRow.interestedCourseIds || []), ...(waMenuRow.enrolledCourseId ? [waMenuRow.enrolledCourseId] : [])])];
      const waCourseName = waCourseIds.length > 0 ? (() => { const id = waCourseIds[0]; return id.startsWith('bundle:') ? (bundles.find(b => b.id === id.replace('bundle:', ''))?.title || 'برامجنا') : (courses.find(c => c.id === id)?.title || bundles.find(b => b.id === id)?.title || 'برامجنا'); })() : 'برامجنا';
      const firstName = waMenuRow.name.split(' ')[0];
      const waPhone = toDialable(waMenuRow.phone);
      const templates = [
        {
          cat: '🟢 تعريف وتواصل أولي',
          items: [
            {
              label: '👋 تعريف أولي',
              text: `السلام عليكم ورحمة الله 🌹\nتواصلنا معك بخصوص اهتمامك بـ "${waCourseName}" 💚\n\nهل أنت متاح لدقيقتين نعرفك فيها عن تفاصيل البرنامج؟`,
            },
            {
              label: '📞 بعد محاولة اتصال',
              text: `السلام عليكم ${firstName} 😊\nحاولت التواصل معك هاتفياً ولم أتمكن من الوصول إليك.\n\nراسلني هنا في أي وقت مناسب لك للحديث عن "${waCourseName}" 🎓`,
            },
          ],
        },
        {
          cat: '🔔 متابعة ومهتم',
          items: [
            {
              label: '🔔 تذكير متابعة',
              text: `السلام عليكم ${firstName} 😊\n\nأردت فقط الاطمئنان عليك — هل لديك أي استفسار عن "${waCourseName}"?\n\nنحن هنا للمساعدة في أي وقت! 🎓`,
            },
            {
              label: '📅 تأكيد موعد',
              text: `السلام عليكم ${firstName}\n\nنود تأكيد موعدك معنا للتعرف على "${waCourseName}".\n\nهل الوقت مناسب لك؟ 🙏`,
            },
            {
              label: '💡 معلومات إضافية',
              text: `السلام عليكم ${firstName} 🌟\n\nأرسل لك بعض المعلومات الإضافية عن "${waCourseName}" لمساعدتك في اتخاذ القرار:\n\n✔️ الوحدات والمحتوى\n✔️ الشهادة والاعتماد\n✔️ طرق الدفع المتاحة\n\nهل تريد معرفة المزيد؟`,
            },
          ],
        },
        {
          cat: '🎉 عروض وحوافز',
          items: [
            {
              label: '🎉 عرض خاص',
              text: `السلام عليكم ${firstName} 🎉\n\nلدينا عرض محدود المدة على "${waCourseName}"!\n\nتواصل معنا اليوم لتعرف التفاصيل — العرض ينتهي قريباً ⏰`,
            },
            {
              label: '🏆 قصة نجاح',
              text: `السلام عليكم ${firstName} 🌟\n\nأحببت مشاركتك قصة نجاح إحدى خريجات "${waCourseName}" لتتحفز وتكمل معنا الرحلة 💪\n\n[أضف قصة نجاح هنا]\n\nهل أنت مستعد/ة للبدء؟ 🎓`,
            },
          ],
        },
        {
          cat: '🔁 إعادة تفعيل',
          items: [
            {
              label: '💤 إعادة تفعيل بارد',
              text: `السلام عليكم ${firstName} 🌹\n\nمر علينا وقت منذ آخر تواصل — أردت التحقق من أنك بخير وإن كان لا يزال لديك اهتمام بـ "${waCourseName}".\n\nلا يوجد أي ضغط، فقط أُعلمنا إذا تغير شيء 😊`,
            },
            {
              label: '🆕 محتوى جديد',
              text: `السلام عليكم ${firstName}!\n\nلدينا تحديثات جديدة على برنامج "${waCourseName}" قد تهمك 🎯\n\nهل تود الاطلاع عليها؟`,
            },
          ],
        },
      ];
      return (
  <Modal
    open
    onClose={() => setWaMenuRow(null)}
    title="رسائل واتساب جاهزة"
    subtitle={`${waMenuRow.name} — ${phoneShown(waMenuRow.phone)}`}
  >
            <div className="space-y-4">
              {templates.map(cat => (
                <div key={cat.cat}>
                  <p className="text-[11px] font-bold text-gray-500 mb-1.5 uppercase tracking-wide">{cat.cat}</p>
                  <div className="space-y-1.5">
                    {cat.items.map(t => (
                      <div key={t.label} className="flex items-center gap-2 p-2.5 rounded-xl border border-gray-200 hover:bg-green-50 hover:border-green-300 transition group">
                        <span className="text-sm font-bold text-gray-700 group-hover:text-green-700 flex-1">{t.label}</span>
                        <button
                          onClick={() => { navigator.clipboard?.writeText(t.text).catch(() => {}); }}
                          title="نسخ النص"
                          className="p-1 rounded-lg bg-gray-50 text-gray-400 hover:bg-gray-200 hover:text-gray-700 text-xs flex-shrink-0">
                          📋
                        </button>
                        <a
                          href={`https://wa.me/${waPhone}?text=${encodeURIComponent(t.text)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setWaMenuRow(null)}
                          className="px-2.5 py-1 bg-green-500 text-white rounded-lg text-[11px] font-bold hover:bg-green-600 flex-shrink-0">
                          إرسال ↗
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {/* Quick direct WA */}
              <div className="pt-2 border-t border-gray-100">
                <a
                  href={`https://wa.me/${waPhone}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setWaMenuRow(null)}
                  className="flex items-center justify-center gap-2 py-2.5 bg-green-500 text-white rounded-xl font-bold text-sm hover:bg-green-600 transition">
                  💬 فتح واتساب مباشرة
                </a>
              </div>
            </div>
  </Modal>
      );
    })()}

    </>
  );
}
