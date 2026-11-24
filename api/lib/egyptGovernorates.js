'use strict';

/** Egypt's 27 governorates, as the shipping sheet and the «في الشحن» dialog name them (admin/constants/egyptGovernorates.ts holds the same list; a test pins them equal). */
const EGYPT_GOVERNORATES = Object.freeze([
  'القاهرة', 'الجيزة', 'الإسكندرية', 'الدقهلية', 'البحر الأحمر', 'البحيرة', 'الفيوم', 'الغربية', 'الإسماعيلية', 'المنوفية', 'المنيا', 'القليوبية', 'الوادي الجديد', 'السويس',
  'أسوان', 'أسيوط', 'بني سويف', 'بورسعيد', 'دمياط', 'الشرقية', 'جنوب سيناء', 'كفر الشيخ', 'مطروح', 'الأقصر', 'قنا', 'شمال سيناء', 'سوهاج',
]);

const isGovernorate = value => EGYPT_GOVERNORATES.includes(String(value || '').trim());

module.exports = { EGYPT_GOVERNORATES, isGovernorate };
