# هيكل كود موقع المعهد (mahadnafsy) — الخريطة والمشاكل وخطة الترتيب

اتكتب 12 ديسمبر 2026 على فرع `refactor/structure`، المبني على `claude/seo-quick-wins` (اللي مبني على `arch-6dec`، النسخة اللي عليها الموقع الحي).
كل الأرقام هنا محسوبة من الكود بأوامر بحث وتحليل للـ imports، مش من قياس على السيرفر. الملف ده خريطة وخطة بس: لسه مفيش ولا سطر كود اتغيّر.

## 1. الأجزاء وحجمها

| الجزء | إيه هو | الحجم |
|---|---|---|
| `client/` | موقع العملاء (React 19 + Vite + react-router). 30 صفحة في `pages/`، المكوّنات في `components/`، المنطق في `lib/` | 153 ملف، ~25 ألف سطر |
| `admin/` | لوحة التحكم (React 19 + Vite). 174 تبويب في `pages/dashboard/tabs/` | 954 ملف، ~126 ألف سطر |
| `shared/` | كود TypeScript مشترك بين `client` و`admin`: أسماء، أسعار، تواريخ القاهرة، إعدادات المحتوى الافتراضية، ومكوّنات واجهة في `shared/ui/` | 44 ملف، ~3,900 سطر |
| `api/` | السيرفر (Node + Express، CommonJS، MySQL عن طريق `mysql2`). `routes/` (196 ملف) ← `lib/` (497 ملف) ← `lib/db.js`. 424 migration و1,308 ملف اختبار | 2,194 ملف، ~277 ألف سطر |
| `tools/` | سكريبتات فحص ونشر: توليد صفحات السيو (`generate-seo.mjs`)، فحوصات قبل النشر، تدقيق الصلاحيات والمكرر | 91 ملف |
| `ws-server/` | سيرفر WebSocket صغير منفصل | ملف واحد |
| `deploy/`، `e2e/`، `docs/` | سكريبتات النشر و nginx، اختبارات Playwright، التقارير | — |

## 2. البيانات بتمشي إزاي

```
MySQL ──> api/lib/db.js (pool)
            │
            ▼
api/lib/*.js  (منطق العمل: الدفع، العملاء، الكورسات، الإشعارات…)
            │
            ▼
api/routes/*.js  ── تتركّب في api/lib/httpApp.js ── api/server.js يشغّلها
            │   (كل المسارات تحت /api ، و nginx بيوصّل /api للسيرفر)
            ▼
┌───────────────────────────────┬────────────────────────────────────┐
│ client/lib/mysqlapi.ts         │ admin/lib/api/transport.ts          │
│ (apiFetch: مهلة 8ث، إعادة       │ (apiFetch: نفس الفكرة + ردود        │
│  محاولة للقراءة، مشاركة الطلبات │  bootstrap المحفوظة + إنهاء الجلسة)  │
│  المتطابقة، إنهاء الجلسة)        │  + admin/lib/api/*Api.ts لكل قسم     │
└──────────────┬────────────────┴─────────────────┬──────────────────┘
               ▼                                  ▼
client/context/SiteDataContext.tsx       admin/context/SiteDataContext.tsx
               ▼                                  ▼
          صفحات الموقع                         تبويبات اللوحة
```

السيو: `api/lib/seoPages.js` فيه عناوين ووصف الصفحات الثابتة. `tools/generate-seo.mjs` بيقرأه وقت البناء ويكتب `dist/<path>/index.html` لكل صفحة + `sitemap.xml`. وفي المتصفح `client/lib/useSeo.ts` و`seoText.ts` و`pageSeoOverrides.ts` بيحطوا العنوان بعد ما الصفحة تفتح.

`shared/` بيستخدمه الـ `admin` (695 import) والـ `client` (116 import). الـ `api` مش بيستخدمه خالص (هو JavaScript و`shared/` TypeScript)، فأي قيمة لازم تبقى في الاتنين متكتبة مرتين.

## 3. المشاكل اللي لقيتها

### 3.1 أنواع البيانات (types) متكررة بين الموقع واللوحة
- `client/types.ts` (1,076 سطر) و`admin/types.ts` (1,579 سطر) فيهم **80 نوع بنفس الاسم**.
- **47 منهم متطابقين حرف بحرف** (مثلاً `Currency`، `Price`، `Therapist`، `CourseMaterial`، `LeadStatus`، `QuizQuestion`، `InboxMessage`…). أي تعديل لازم يتعمل في مكانين.
- **33 اختلفوا** مع الوقت (مثلاً `Course`: اللوحة فيها `accessMonths` و`seo_title` و`isPublished` والموقع لأ؛ وكمان `AuthUser`، `Bundle`، `OrderItem`، `PaymentRecord`، `StaffMember`…). أغلبهم اللوحة فيها حقول زيادة، ودا طبيعي، بس لازم يبقى فيه نوع أساسي واحد واللوحة تزوّد عليه.

### 3.2 ملفات مكررة بين `client/` و`admin/`
| الملف | الحالة |
|---|---|
| `constants.ts` | متطابق 100% في الاتنين |
| `lib/webLink.ts` | نفس الكود، الفرق في التعليقات بس |
| `lib/whatsappLink.ts` | نسخة اللوحة جزء من نسخة الموقع (الموقع فيه دالة زيادة لرقم المعهد) |
| `lib/consultations.ts` | نفس الكود تقريباً، الموقع فيه دالتين زيادة (`expressPrice`، `expressBookable`) |
| `lib/paymentMethods.ts` (admin) | فيه نسخة أكبر في `shared/paymentMethods.ts` |

### 3.3 طلبات الـ API مش ماشية من مكان واحد
عندنا عميل API محترم في كل تطبيق (مهلة، إعادة محاولة، إنهاء الجلسة لما تخلص)، لكن فيه ملفات كتير بتنادي `fetch` بنفسها وبتتجاهله:
- **الموقع: 20 ملف** (منهم `Checkout.tsx`، `StandalonePayment.tsx`، `PaymentSuccess.tsx`، `StudentSupportTab.tsx`، `StudentInstallmentsPanel.tsx`، `Faq.tsx`، `JoinStaff.tsx`، `Activate.tsx`، `GlobalSearch.tsx`، `LeadCaptureWidget.tsx`…). كلهم كاتبين `/api` بإيدهم (فبيتجاهلوا `VITE_API_URL`)، ومن غير مهلة، وكل واحد بيتعامل مع الخطأ بطريقته.
- **اللوحة: ~50 ملف** (تبويبات HR، المالية، الإعدادات، ملف الموظف…) بينادوا `fetch` مع `adminAuthHeaders()`. غير إنهم من غير مهلة وإعادة محاولة، **الكتابة منهم مش بتمسح ردود الـ bootstrap المحفوظة** زي ما `transport.ts` بيعمل، فممكن شاشة تفضل تعرض رقم قديم بعد حفظ.

### 3.4 imports دايرية (ملف بيستورد ملف بيستورده تاني)
10 دواير:
- الموقع: `lib/funnel.ts` ↔ `lib/tracking.ts`
- اللوحة: `lib/agreedPrice.ts` ↔ `types.ts`؛ `context/siteDataSlices.tsx` ↔ `context/SiteDataContext.tsx`؛ دايرة من 10 ملفات في `components/payment-modal/` مع `lib/photoNeeds.ts`؛ دايرة من 6 ملفات في `tabs/management/` مع `ManagementHubTab.tsx`
- السيرفر: دايرة كبيرة من 32 ملف حوالين الإشعارات والرسائل (`notification`، `outbox`، `whatsapp`، `push`، `messagingChannels`، `marketingConsent`، `opsAssistant`…)؛ `fxRefresh` ↔ `finance`؛ 5 ملفات تخزين (`storageOffload`، `storageLedger`، `storedFiles`، `mediaImages`، `objectStorage`)؛ `inboxBot` ↔ `pageAudience` ↔ `messenger`؛ `messenger-webhook` ↔ `facebook-leads-webhook`.
  في السيرفر أغلبهم شغالين لأن الـ `require` جوه الدوال (متأخر)، فهما مش عُطل حالي، لكن بيصعّبوا الفهم والاختبار.

### 3.5 نفس القيمة متعرّفة في أكتر من مكان
- **رابط الموقع** `https://mahadnafsy.com` مكتوب كقيمة احتياطية **27 مرة** في `api/` (غير الاختبارات)، وبيتقرا من **3 متغيرات بيئة مختلفة**: `CLIENT_URL` (13 ملف)، `PUBLIC_SITE_URL` (4)، `SEO_SITE_URL` (1).
- **اسم المعهد** `معهد الدراسات النفسية`: معرّف كـ `SITE_NAME` في مكانين (`api/lib/seoPages.js` و`client/lib/seoText.ts`)، ومكتوب نص صريح ~88 مرة في الموقع و~90 في السيرفر.
- **تليفون المعهد**: القيمة الافتراضية في `shared/siteContentDefaults.ts`، ومتكررة تاني كـ `|| '01020107722'` في `client/components/Footer.tsx` و`client/pages/Contact.tsx`.

### 3.6 ترتيب الملفات
- 5 تقارير بتواريخ في جذر المشروع (`OPEN_PROBLEMS_20261031_AR.md`، `OWNER_CHECKLIST_…`، `SYSTEM_*`) مكانها الطبيعي `docs/`.
- `admin/api-proxy.php` و`admin/public/api-proxy.php` نسختين متطابقتين.
- مجلد `ws-server/` منفصل بـ `package.json` لوحده.

### 3.7 حاجات افتكرتها ميتة وطلعت لأ
- `admin/pages/dashboard/tabs/leads/useLeadEffectiveRecords.ts`: مفيش ملف في اللوحة بيستورده، لكن اختبار التكامل بيستخدمه كمرجع. يفضل.
- أغلب المسارات "الناقصة" في اختبارات `api/tests/` بتتبني وقت الاختبار، مش ناقصة فعلاً.

### 3.8 خريطة Graphify (كل الكود، من غير إنترنت)
- 17,678 عقدة و52,203 رابط، متقسمين لـ 513 مجموعة. 56 مجموعة منهم خالطة الموقع واللوحة و`shared/` مع بعض، ودا اللي بيخلّي "كل جزء شغال لوحده" وفي نفس الوقت ماسك في التاني.
- أكتر حاجات الكود معتمد عليها: `mysqlAdmin` (343)، `pool` (337)، `uuidv4` (263)، `cairoDateOnly` (225)، `Modal` (218)، `confirmDialog` (212)، `cairoToday` (169)، `useSiteData` (162).
- 20 دايرة استيراد. أهمهم:
  - **قلب الفلوس في السيرفر**: `clientMoney` ↔ `planFollowsMoney` ↔ `installmentAuto`، و`agreedPrice` → `planFollowsMoney` → `clientMoney` → `clientItems` → `agreedPrice`. دي أخطر دايرة لأن ترتيب التحميل بيحدد مين يشوف الدالة جاهزة.
  - **قاعدة البيانات**: `db.js` → `performanceMonitor` → `opsWatchdog` → (`outbox` / `ownerDailyReport` / `notification` / `tenantContext`) → `db.js`.
  - التخزين (`mediaImages` / `storedFiles` / `objectStorage` / `storageOffload` / `storageLedger`)، والماسنجر والبوت، و`finance` ↔ `fxRefresh`.
  - في الواجهات: `funnel` ↔ `tracking`، `SiteDataContext` ↔ `siteDataSlices`، شباك الدفع (10 ملفات مع `photoNeeds`)، و`ManagementHubTab` مع كروته.

### 3.9 أول فحص Desloppify (محلي، من غير مراجعة بالذكاء الاصطناعي)
- الدرجة الموضوعية (الكواشف الآلية بس) للواجهات: **75.5 من 100** بعد الخطوات 1–4. الدرجة "الكاملة" 18.9 لأن 75% منها مراجعة بالذكاء الاصطناعي ما اتعملتش عشان الكود ميطلعش برّه.
- 196 استيراد/متغير مش مستخدم: اتشال منهم 189 استيراد (الخطوة 4.5)، والباقي متغيرات محتاجة مراجعة بالإيد.
- الـ 28 "مشكلة أمان" راجعتهم واحدة واحدة: كلهم إنذار كاذب. الـ `innerHTML` متنضف بـ `sanitizeRichHtml`، وكل `JSON.parse` جوه `try`، و"الأسرار" أسماء مفاتيح (`credentials: 'same-origin'`، اسم مفتاح تخزين)، وفك الـ JWT في المتصفح بس عشان يعرف ميعاد انتهائه والسيرفر هو اللي بيتحقق.
- اختبارات الواجهات نفسها قليلة جداً (صحة الاختبارات 0.3%): الاختبارات كلها في `api/tests/`. فحص أوسع شغال عليه مساعد تاني وهيبعت قايمة متأكَّد منها.

### 3.10 نفس البيان محفوظ في أكتر من مكان (سبب أعطال الحفظ)
مساعد الاختبارات لقى إن الأعطال اللي قلت عليها (الدفعة اللي متتحفظش، الاسم الإنجليزي والكورس اللي بيتطلبوا تاني) سببها واحد: نفس المعلومة متخزنة في كذا جدول، وكل شاشة بتقرا نسخة مختلفة.
- **اسم العميل بالإنجليزي**: `subscribers.name_en` (الأصل) + `certificate_requests.name_en` + `course_completions.cert_name_en`. فيه دالة واحدة صح (`api/lib/clientEnglishName.js` → `setClientEnglishName`) بتحدّث الكل، لكن مش كل مسار حفظ بيمر بيها: تعديل الاسم على شهادة بيحفظه على الشهادة دي بس.
- **اسم الكورس بالإنجليزي**: `courses.title_en` + `course_completions.cert_course_en` على كل شهادة.
- **نوع الشهادة**: شباك دفع الدقي مش بيبعته، فالسيرفر بيرفض الدفعة وفي نفس الوقت الإيصال بيظهر.
- **حجز فيه أكتر من بند برقم عملية واحد**: بيتحفظ أول بند بس.
- شباك الدفع مش بيملا اسم العميل المحفوظ.

## 4. الشكل المقترح

```
shared/
  types/        ← الأنواع الأساسية المشتركة (الـ 47 المتطابقين + أساس الـ 33 المختلفين)
  site/         ← هوية المعهد: الاسم، الرابط الافتراضي، رقم التليفون الافتراضي (من siteContentDefaults)
  links/        ← webLink, whatsappLink
  consultations.ts, constants.ts
  ui/           ← زي ما هو
client/  admin/
  types.ts      ← بيعيد تصدير shared/types ويزوّد الخاص بيه بس (فمفيش ملف تاني يتغيّر)
  lib/…         ← الملفات المكررة تبقى سطر re-export أو تتشال
api/lib/siteUrl.js ← قيمة واحدة للرابط الافتراضي في السيرفر (اتعملت في الخطوة 3)
```

القاعدة: أي طلب API في الموقع يمشي من `client/lib/mysqlapi.ts`، وفي اللوحة من `admin/lib/api/transport.ts`.

## 5. الخطة، خطوة خطوة (الأأمن الأول)

كل خطوة: build + typecheck + lint + الاختبارات، وبعدين commit صغير لوحده. ولا رابط ولا مسار ولا مخرَج سيو يتغيّر.

| # | الخطوة | الخطورة | ليه آمنة |
|---|---|---|---|
| 1 | نقل الـ 47 نوع المتطابقين لـ `shared/types/`، و`client/types.ts` و`admin/types.ts` يعيدوا تصديرهم | قليلة | أنواع بس، مبتطلعش في الكود المبني؛ الـ typecheck بيأكدها |
| 2 | `constants.ts` و`webLink.ts` و`whatsappLink.ts` و`consultations.ts` نسخة واحدة في `shared/`، والقديم يبقى re-export | قليلة | نفس الكود، والاستيرادات القديمة تفضل شغالة |
| 3 | `SITE_NAME` ورابط الموقع الافتراضي في مكان واحد لكل ناحية (`shared/site/` للواجهات، `api/lib/siteIdentity.js` للسيرفر). كل متغير بيئة يفضل زي ما هو | قليلة | القيمة نفسها، بس متعرّفة مرة واحدة |
| 4 | الـ Footer والـ Contact ياخدوا التليفون الاحتياطي من `siteContentDefaults` بدل ما يكرروه | قليلة | نفس الرقم |
| 5 | فك الدواير في الواجهات (funnel/tracking، agreedPrice/types، siteDataSlices، payment-modal، management) بنقل الجزء المشترك لملف صغير | متوسطة | ترتيب استيرادات بس؛ build + اختبارات الشاشات |
| 6 | طلبات الموقع الـ 20 تمشي من `mysqlapi.ts`: القراءة الأول، والكتابة بعدها، وصفحات الدفع آخر حاجة ولوحدها | متوسطة | بيتغيّر سلوك صغير مقصود: مهلة 8 ثواني وإعادة محاولة للقراءة بس (الكتابة متتعادش أبداً) |
| 7 | طلبات اللوحة الـ ~50 تمشي من `transport.ts`، قسم قسم (HR، المالية، الإعدادات…) | متوسطة | نفس اللي فوق + الكتابة هتمسح ردود الـ bootstrap القديمة (دا تصليح) |
| 8 | ترتيب: التقارير اللي في الجذر لـ `docs/archive/` | قليلة | ملفات توثيق |
| 9 | **مصدر واحد للاسم الإنجليزي واسم الكورس ونوع الشهادة**: كل مسار حفظ يمر بدالة واحدة لكل بيان (زي `setClientEnglishName`)، والشاشات تقرا من الأصل. كل تصليح لوحده ومعاه اختبار بيعيد العطل الأول | متوسطة | الاختبار بيفشل قبل التصليح وينجح بعده، وباقي الاختبارات زي ما هي |

**اللي اتعمل لحد دلوقتي** على فرع `refactor/structure`: الخطوات 1–4، وشيل 189 استيراد مش مستخدم. بعد كل خطوة الـ typecheck والـ lint والبناء والاختبارات نفس نتيجة قبل الشغل (6 اختبارات كانت فاشلة من الأول، منهم قاعدة `seoWholeSite` اللي اتكسرت في فرع السيو نفسه). في شيل الاستيرادات، ملفات البناء طلعت متطابقة بايت ببايت مع اللي قبلها.

### محتاج قرارك (مش ترتيب كود)
- **متغيرات رابط الموقع الـ 3** (`CLIENT_URL` / `PUBLIC_SITE_URL` / `SEO_SITE_URL`): توحيدهم في متغير واحد بيغيّر إعدادات السيرفر نفسه. في الخطة هسيبهم زي ما هما.
- **نسختين `api-proxy.php`** في اللوحة: محتاج أعرف أنهي واحدة السيرفر بيستخدمها قبل ما أشيل التانية.
- **دواير السيرفر الكبيرة** (الإشعارات، التخزين): شغالة دلوقتي، وفكّها شغل كبير على كود الدفع والرسائل. مقترح نسيبها لمرحلة بعدين.
- **دمج الـ 33 نوع المختلفين**: بعضهم مختلف لأن الموقع فعلاً بياخد بيانات أقل من اللوحة. هعمل نوع أساسي مشترك واللوحة تزوّد عليه، من غير ما أغيّر شكل البيانات اللي السيرفر بيبعتها.
