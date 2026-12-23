// The words a personal trainer's business uses where a gym's uses others, as MTDRB Go
// does (mtdrb-go/lib/access.ts termsFor): clients, sessions, packages and "your
// business". While a trainer's business is signed in they are laid over the dashboard's
// own text, so every screen says them without checking the kind itself; a gym (or
// signing out) puts the original text back. Every key here must exist in each language
// it gives words for (businessWording.test.ts checks), so there is always an original
// to restore.

import i18n from "./i18n";
import type { BusinessKind } from "./types/business";

/** Both languages, except Arabic's own plural forms (_zero, _two, _few, _many), which English doesn't have. */
type Words = { en: string; ar: string } | { en?: undefined; ar: string };

export const TRAINER_WORDING: Record<string, Words> = {
  "sidebar.members": { en: "Clients", ar: "العملاء" },
  "sidebar.classes": { en: "Sessions", ar: "الجلسات" },

  "dashboard.activeMembers": { en: "Active Clients", ar: "العملاء النشطون" },
  "dashboard.members": { en: "Clients", ar: "العملاء" },
  "dashboard.classes": { en: "Sessions", ar: "الجلسات" },
  "dashboard.welcomeMessage": { en: "Here's how your business is doing today.", ar: "إليك أداء عملك اليوم." },
  "dashboard.classAttendance": { en: "Session Attendance", ar: "حضور الجلسات" },
  "dashboard.memberSatisfaction": { en: "Client Satisfaction", ar: "رضا العملاء" },
  "dashboard.basedOnTrainerRatings": { en: "Based on your ratings", ar: "بناءً على تقييماتك" },
  "dashboard.membersInGym": { en: "Clients Checked In", ar: "العملاء الحاضرون" },
  "dashboard.classesRunning": { en: "Sessions Running", ar: "الجلسات الجارية" },
  "dashboard.realtimeGymStatus": { en: "Today's status", ar: "حالة اليوم" },
  "dashboard.memberRetention": { en: "Client Retention", ar: "الاحتفاظ بالعملاء" },
  "dashboard.memberInsights": { en: "Client Insights", ar: "رؤى العملاء" },
  "dashboard.trainerRating": { en: "Your Rating", ar: "تقييمك" },

  "setupChecklist.title": { en: "Get your business set up", ar: "جهّز عملك" },
  "setupChecklist.items.plan.title": { en: "Create a package", ar: "أنشئ باقة" },
  "setupChecklist.items.plan.hint": {
    en: "What clients buy: monthly coaching, session packs, single sessions.",
    ar: "ما يشتريه العملاء: تدريب شهري، باقات جلسات، جلسات مفردة.",
  },
  "setupChecklist.items.member.title": { en: "Add your first client", ar: "أضف أول عميل" },
  "setupChecklist.items.member.hint": { en: "Add one by hand, or import your list.", ar: "أضف عميلاً يدوياً أو استورد قائمتك." },
  "setupChecklist.items.class.title": { en: "Schedule a session", ar: "جدول جلسة" },
  "setupChecklist.items.class.hint": { en: "Put your sessions in so clients can book.", ar: "أضف جلساتك حتى يتمكن العملاء من الحجز." },

  "automations.consent": {
    en: "These are service messages, not adverts, so please don't put offers in them. Clients can turn them off, and you can do it for them on their record.",
    ar: "هذه رسائل خدمة لا إعلانات، فنرجو ألا تضع فيها عروضًا. يستطيع العملاء إيقافها، وتستطيع إيقافها لهم من سجلهم.",
  },
  "automations.optedOut_one": { en: "{{count}} client has turned them off.", ar: "أوقفها عميل واحد." },
  "automations.optedOut_other": { en: "{{count}} clients have turned them off.", ar: "أوقفها {{count}} عميل." },
  "automations.optedOut_two": { ar: "أوقفها عميلان." },
  "automations.optedOut_few": { ar: "أوقفها {{count}} عملاء." },
  "automations.optedOut_many": { ar: "أوقفها {{count}} عميلًا." },
  "automations.fields.class": { en: "session name", ar: "اسم الجلسة" },
  "automations.kinds.renewal.title": { en: "Package ending soon", ar: "قرب انتهاء الباقة" },
  "automations.kinds.expired.title": { en: "Package ended", ar: "انتهاء الباقة" },
  "automations.kinds.birthday.hint": { en: "To current clients with a date of birth on their record.", ar: "للعملاء الحاليين المسجّل تاريخ ميلادهم." },
  "automations.kinds.inactive.hint": {
    en: "Once for each time they stay away. Not to anyone frozen or with a session booked.",
    ar: "مرة واحدة لكل غياب. لا تذهب لمن جمّد باقته أو حجز جلسة.",
  },
  "automations.kinds.inactive.days": { en: "Days since their last session", ar: "عدد الأيام منذ آخر جلسة" },
  "automations.kinds.welcome.hint": { en: "To new clients. Not to people you import.", ar: "للعملاء الجدد. لا تذهب لمن تستوردهم." },
  "automations.kinds.class_reminder.title": { en: "Session reminder", ar: "تذكير بالجلسة" },
  "automations.kinds.class_reminder.days": { en: "Days before the session", ar: "عدد الأيام قبل الجلسة" },
  "members.reminders.hint": {
    en: "About their package, payments and sessions. Turn it off if they ask you to.",
    ar: "عن باقته ومدفوعاته وجلساته. أوقفها إذا طلب ذلك.",
  },

  "tour.steps.members.title": { en: "Clients", ar: "العملاء" },
  "tour.steps.members.body": {
    en: "Everyone you train: their package, goals, payments and app access.",
    ar: "كل من تدربهم: باقاتهم وأهدافهم ومدفوعاتهم ووصولهم إلى التطبيق.",
  },
  "tour.steps.classes.title": { en: "Sessions", ar: "الجلسات" },
  "tour.steps.classes.body": { en: "Your calendar. Schedule a session, and see who booked and who came.", ar: "تقويمك. أضف جلسة وشاهد من حجز ومن حضر." },
  "tour.steps.search.body": { en: "Find a client by name, email or phone from any screen.", ar: "ابحث عن عميل بالاسم أو البريد أو الهاتف من أي شاشة." },

  "members.smartMemberManagement": { en: "Clients", ar: "العملاء" },
  "members.intelligentTracking": { en: "Your clients, packages and sessions.", ar: "عملاؤك وباقاتهم وجلساتهم." },
  "members.title": { en: "Clients", ar: "العملاء" },
  "members.addMember": { en: "Add Client", ar: "إضافة عميل" },
  "members.editMember": { en: "Edit Client", ar: "تعديل العميل" },
  "members.deleteMember": { en: "Delete Client", ar: "حذف العميل" },
  "members.totalMembers": { en: "Total Clients", ar: "إجمالي العملاء" },
  "members.activeMembers": { en: "Active Clients", ar: "العملاء النشطون" },
  "members.viewAllMembers": { en: "View All Clients", ar: "عرض كل العملاء" },
  "members.searchPlaceholder": { en: "Search clients by name, email, or phone...", ar: "ابحث عن العملاء بالاسم أو البريد أو الهاتف..." },
  "members.allMembers": { en: "All Clients", ar: "كل العملاء" },
  "members.addNewMember": { en: "Add New Client", ar: "إضافة عميل جديد" },
  "members.importMembers": { en: "Import Clients", ar: "استيراد العملاء" },
  "members.noMembersFound": { en: "No clients found", ar: "لم يتم العثور على عملاء" },
  "members.viewProfileTitle": { en: "Client Profile", ar: "ملف العميل" },
  "members.deleteMemberTitle": { en: "Delete Client", ar: "حذف العميل" },

  "memberGoals.noGoal": { en: "No goal set for this client yet.", ar: "لم يُحدَّد هدف لهذا العميل بعد." },
  "memberGoals.notesHint": {
    en: "The client can read this in MTDRB Go once their account is connected.",
    ar: "يستطيع العميل قراءة هذا في MTDRB Go بعد ربط حسابه.",
  },
  "memberGoals.summary.title": { en: "Clients by goal", ar: "العملاء حسب الهدف" },
  "memberGoals.summary.withGoal": {
    en: "{{count}} of {{total}} active clients have a goal",
    ar: "العملاء النشطون الذين لديهم هدف: {{count}} من {{total}}",
  },
  "memberGoals.summary.members": { en: "Clients: {{count}}", ar: "العملاء: {{count}}" },
  "memberGoals.summary.empty": {
    en: "No goals yet. Set one from a client's profile, under Goals & progress.",
    ar: "لا توجد أهداف بعد. حدّد هدفًا من ملف العميل ضمن الأهداف والتقدّم.",
  },
  "memberGoals.summary.failed": { en: "Clients by goal couldn't be loaded.", ar: "تعذّر تحميل العملاء حسب الهدف." },
  "memberGoals.log.notLinked": {
    en: "This client hasn't connected MTDRB Go, so only the sessions you log are here.",
    ar: "لم يربط هذا العميل تطبيق MTDRB Go، لذلك تظهر هنا الجلسات التي تسجّلها فقط.",
  },
  // The app offers sharing to a trainer's clients, so only they are told how.
  "memberGoals.log.notShared": {
    en: "This client uses MTDRB Go but doesn't share their own log with you. They can turn sharing on in the app. Only the sessions you log are here.",
    ar: "يستخدم هذا العميل MTDRB Go لكنه لا يشارك سجله الخاص معك. يمكنه تفعيل المشاركة في التطبيق. تظهر هنا الجلسات التي تسجّلها فقط.",
  },

  "classes.smartClassManagement": { en: "Sessions", ar: "الجلسات" },
  "classes.intelligentScheduling": { en: "Your schedule and bookings.", ar: "جدولك وحجوزاتك." },
  "classes.title": { en: "Sessions", ar: "الجلسات" },
  "classes.addClass": { en: "Add Session", ar: "إضافة جلسة" },
  "classes.editClass": { en: "Edit Session", ar: "تعديل الجلسة" },
  "classes.deleteClass": { en: "Delete Session", ar: "حذف الجلسة" },
  "classes.totalClasses": { en: "Total Sessions", ar: "إجمالي الجلسات" },
  "classes.allClasses": { en: "All Sessions", ar: "كل الجلسات" },
  "classes.viewAllClasses": { en: "View All Sessions", ar: "عرض كل الجلسات" },
  "classes.searchPlaceholder": { en: "Search sessions by name or time...", ar: "ابحث عن الجلسات بالاسم أو الوقت..." },
  "classes.noClassesFound": { en: "No Sessions Found", ar: "لم يتم العثور على جلسات" },
  "classes.addYourFirstClass": { en: "Add Your First Session", ar: "أضف أول جلسة" },
  "classes.addNewClass": { en: "Add New Session", ar: "إضافة جلسة جديدة" },
  "classes.createNewClassWithSmartScheduling": { en: "Create a new session", ar: "أنشئ جلسة جديدة" },
  "classes.createClass": { en: "Create Session", ar: "إنشاء جلسة" },
  "classes.searchClasses": { en: "Search sessions...", ar: "ابحث عن الجلسات..." },

  "plans.title": { en: "Packages", ar: "الباقات" },
  "plans.subtitle": { en: "Your packages and their prices.", ar: "باقاتك وأسعارها." },
  "plans.overview": { en: "Package overview", ar: "نظرة عامة على الباقات" },
  "plans.overviewSubtitle": { en: "How your packages are doing", ar: "أداء باقاتك" },
  "plans.membershipPlans": { en: "Packages", ar: "الباقات" },
  "plans.totalPlans": { en: "Total packages", ar: "إجمالي الباقات" },
  "plans.activePlans": { en: "Active packages", ar: "الباقات النشطة" },
  "plans.totalMembers": { en: "Total clients", ar: "إجمالي العملاء" },
  "plans.createPlan": { en: "Create package", ar: "إنشاء باقة" },
  "plans.search": { en: "Search packages…", ar: "ابحث في الباقات…" },
  "plans.noPlans": { en: "No packages found", ar: "لم يتم العثور على باقات" },
  "plans.noPlansDescription": { en: "Create your first package to set your prices.", ar: "أنشئ أول باقة لتحديد أسعارك." },
  "plans.createFirst": { en: "Create first package", ar: "إنشاء أول باقة" },
  "plans.editPlan": { en: "Edit package", ar: "تعديل الباقة" },
  "plans.createNewPlan": { en: "Create new package", ar: "إنشاء باقة جديدة" },
  "plans.editPlanSubtitle": { en: "Update this package's price and details", ar: "حدّث سعر هذه الباقة وتفاصيلها" },
  "plans.createPlanSubtitle": { en: "Set up a new package for your clients", ar: "أنشئ باقة جديدة لعملائك" },
  "plans.descriptionPlaceholder": { en: "10 one-to-one sessions", ar: "10 جلسات فردية" },
  "plans.deleteConfirm": { en: "Delete this package? This cannot be undone.", ar: "حذف هذه الباقة؟ لا يمكن التراجع عن ذلك." },
  "plans.deleted": { en: "Package deleted successfully", ar: "تم حذف الباقة بنجاح" },
  "plans.deleteFailed": { en: "Failed to delete package", ar: "تعذر حذف الباقة" },
  "plans.created": { en: "Package created successfully", ar: "تم إنشاء الباقة بنجاح" },
  "plans.updated": { en: "Package updated successfully", ar: "تم تحديث الباقة بنجاح" },
  "plans.planName": { en: "Package name", ar: "اسم الباقة" },
  "plans.performance": { en: "Package performance", ar: "أداء الباقات" },

  "toasts.classCreated": { en: "Session created successfully", ar: "تم إنشاء الجلسة" },
  "toasts.classUpdated": { en: "Session updated successfully", ar: "تم تحديث الجلسة" },
  "toasts.classDeleted": { en: "Session deleted successfully", ar: "تم حذف الجلسة" },
  "toasts.classesLoadFailed": { en: "Could not load sessions", ar: "تعذر تحميل الجلسات" },
  "toasts.classCancelFailed": { en: "Failed to cancel session", ar: "تعذر إلغاء الجلسة" },
  "toasts.classRescheduled": { en: "Session rescheduled successfully!", ar: "تمت إعادة جدولة الجلسة" },
  "toasts.customerRequestAccepted": { en: "Request accepted. {{name}} is now a client.", ar: "تم قبول الطلب. أصبح {{name}} عميلاً." },

  "settings.subtitle": { en: "Manage your business's configuration, branding, and preferences", ar: "إدارة إعدادات عملك والعلامة التجارية والتفضيلات" },
  "settings.gymName": { en: "Business Name", ar: "اسم العمل" },
  "gymConfig.subtitle": {
    en: "Where you work, how you charge tax, and the details printed on invoices.",
    ar: "مكان عملك، وكيف تحتسب الضريبة، والبيانات التي تظهر في الفواتير.",
  },
  "gymConfig.taxEnabled": { en: "I charge sales tax (VAT, GST...)", ar: "أحتسب ضريبة مبيعات (قيمة مضافة أو غيرها)" },
  "gymConfig.taxVaries": {
    en: "{{country}} has no single national rate for personal training. Turn tax on and enter yours if it applies to you.",
    ar: "لا توجد نسبة وطنية موحدة للتدريب الشخصي في {{country}}. فعّل الضريبة وأدخل نسبتك إن كانت تنطبق عليك.",
  },

  "billingTab.notSubscribed": {
    en: "You don't have an active subscription yet. Subscribe to MTDRB Go Pro in the app to unlock your business.",
    ar: "ليس لديك اشتراك نشط بعد. اشترك في MTDRB Go Pro من التطبيق لتفعيل عملك.",
  },
  "billingTab.appStoreNote": {
    en: "MTDRB Go Pro is billed by Apple through the MTDRB Go app. Change or cancel it in your Apple ID settings.",
    ar: "يُدفع اشتراك MTDRB Go Pro عبر Apple من خلال تطبيق MTDRB Go. غيّره أو ألغِه من إعدادات Apple ID.",
  },
  "billingTab.adminOnly": { en: "Only your business's admin can see billing details.", ar: "مدير عملك فقط يمكنه رؤية تفاصيل الفوترة." },

  "dataPrivacy.exportTitle": { en: "Export your business's data", ar: "تصدير بيانات عملك" },
  "dataPrivacy.exportHint": {
    en: "A single file with your clients, packages, sessions, invoices, expenses and settings. Keep it safe: it contains personal data.",
    ar: "ملف واحد يضم العملاء والباقات والجلسات والفواتير والمصروفات والإعدادات. احتفظ به بأمان فهو يحتوي بيانات شخصية.",
  },
  "dataPrivacy.memberTitle": { en: "A client's data request", ar: "طلب بيانات عميل" },
  "dataPrivacy.memberHint": {
    en: "A client can ask what you hold about them. Enter their email to download their record and everything linked to it.",
    ar: "يحق للعميل أن يسأل عمّا تحتفظ به عنه. أدخل بريده الإلكتروني لتنزيل سجله وكل ما يرتبط به.",
  },
  "dataPrivacy.memberEmail": { en: "Client's email", ar: "البريد الإلكتروني للعميل" },
  "dataPrivacy.memberButton": { en: "Download client data", ar: "تنزيل بيانات العميل" },
  "dataPrivacy.memberNotFound": { en: "No client with that email.", ar: "لا يوجد عميل بهذا البريد." },
  "dataPrivacy.deleteGymTitle": { en: "Delete this business and all its data", ar: "حذف هذا العمل وكل بياناته" },
  "dataPrivacy.deleteGymWarning": {
    en: "This permanently deletes your business: clients, sessions, packages, invoices, expenses, uploaded files and settings. It cannot be undone. Download your data first.",
    ar: "سيؤدي هذا إلى حذف عملك نهائياً: العملاء والجلسات والباقات والفواتير والمصروفات والملفات المرفوعة والإعدادات. لا يمكن التراجع عنه. نزّل بياناتك أولاً.",
  },
  "dataPrivacy.deleteGymBillingApple": {
    en: "Deleting your business does not cancel MTDRB Go Pro. Cancel it first in your Apple ID settings, or Apple will keep charging you.",
    ar: "حذف عملك لا يُلغي اشتراك MTDRB Go Pro. ألغِه أولاً من إعدادات Apple ID، وإلا ستستمر Apple في تحصيل الرسوم.",
  },
  "dataPrivacy.typeGymName": { en: "To confirm, type your business's name exactly: {{name}}", ar: "للتأكيد، اكتب اسم عملك كما هو تماماً: {{name}}" },
  "dataPrivacy.deleteGymButton": { en: "Delete business permanently", ar: "حذف العمل نهائياً" },

  "members.memberList": { en: "Client List", ar: "قائمة العملاء" },
  "members.recentMembers": { en: "Recent Clients", ar: "العملاء الأخيرون" },
  "classes.classManagement": { en: "Session Management", ar: "إدارة الجلسات" },
  "classes.className": { en: "Session Name", ar: "اسم الجلسة" },
  "plans.planAnalytics": { en: "Package analytics", ar: "تحليلات الباقات" },
  "plans.memberPlans": { en: "Client packages", ar: "باقات العملاء" },
  "plans.avgPlanValue": { en: "Average package value", ar: "متوسط قيمة الباقة" },
  "plans.popularPlans": { en: "Popular packages", ar: "الباقات الشائعة" },
  "plans.members_one": { en: "{{count}} client", ar: "عميل واحد" },
  "plans.inUse_one": { en: "{{count}} client is on this package, so it can't be deleted. It is already off sale.", ar: "هناك عميل واحد على هذه الباقة، لذلك لا يمكن حذفها. وهي غير معروضة للبيع أصلًا." },
  "plans.inUseConfirm_one": { en: "{{count}} client is on this package, so it can't be deleted. Make it inactive instead? They keep it, and nobody else can be put on it.", ar: "هناك عميل واحد على هذه الباقة، لذلك لا يمكن حذفها. هل تريد جعلها غير نشطة بدلًا من ذلك؟ تبقى له، ولا يمكن وضع أي شخص آخر عليها." },
  "plans.members_two": { ar: "عميلان" },
  "plans.inUse_two": { ar: "هناك عميلان على هذه الباقة، لذلك لا يمكن حذفها. وهي غير معروضة للبيع أصلًا." },
  "plans.inUseConfirm_two": { ar: "هناك عميلان على هذه الباقة، لذلك لا يمكن حذفها. هل تريد جعلها غير نشطة بدلًا من ذلك؟ تبقى لهما، ولا يمكن وضع أي شخص آخر عليها." },
  "plans.members_few": { ar: "{{count}} عملاء" },
  "plans.inUse_few": { ar: "هناك {{count}} عملاء على هذه الباقة، لذلك لا يمكن حذفها. وهي غير معروضة للبيع أصلًا." },
  "plans.inUseConfirm_few": { ar: "هناك {{count}} عملاء على هذه الباقة، لذلك لا يمكن حذفها. هل تريد جعلها غير نشطة بدلًا من ذلك؟ تبقى لهم، ولا يمكن وضع أي شخص آخر عليها." },
  "plans.members_many": { ar: "{{count}} عميلًا" },
  "plans.inUse_many": { ar: "هناك {{count}} عميلًا على هذه الباقة، لذلك لا يمكن حذفها. وهي غير معروضة للبيع أصلًا." },
  "plans.inUseConfirm_many": { ar: "هناك {{count}} عميلًا على هذه الباقة، لذلك لا يمكن حذفها. هل تريد جعلها غير نشطة بدلًا من ذلك؟ تبقى لهم، ولا يمكن وضع أي شخص آخر عليها." },
  "plans.members_other": { en: "{{count}} clients", ar: "{{count}} عميل" },
  "plans.inUse_other": { en: "{{count}} clients are on this package, so it can't be deleted. It is already off sale.", ar: "هناك {{count}} عميل على هذه الباقة، لذلك لا يمكن حذفها. وهي غير معروضة للبيع أصلًا." },
  "plans.inUseConfirm_other": { en: "{{count}} clients are on this package, so it can't be deleted. Make it inactive instead? They keep it, and nobody else can be put on it.", ar: "هناك {{count}} عميل على هذه الباقة، لذلك لا يمكن حذفها. هل تريد جعلها غير نشطة بدلًا من ذلك؟ تبقى لهم، ولا يمكن وضع أي شخص آخر عليها." },
  "plans.members_zero": { ar: "لا عملاء" },
  "plans.performanceSubtitle": { en: "The packages with the most clients", ar: "الباقات الأكثر عملاءً" },
  "tasks.subtitle": { en: "Manage your business and to-dos", ar: "إدارة عملك ومهامك" },
  "billing.member": { en: "Client", ar: "العميل" },
  "analytics.members": { en: "Clients", ar: "العملاء" },
  "analytics.classes": { en: "Sessions", ar: "الجلسات" },

  "customers.marketplace.subtitle": {
    en: "Let people find you in the MTDRB Go app and ask to join. Only what you enter here is shown, plus your active packages if you choose.",
    ar: "دع الناس يجدونك في تطبيق MTDRB Go ويطلبون الانضمام. يظهر فقط ما تدخله هنا، بالإضافة إلى باقاتك النشطة إذا اخترت ذلك.",
  },
  "customers.marketplace.previewKind": { en: "Personal trainer", ar: "مدرب شخصي" },
  "customers.marketplace.previewName": { en: "Your business", ar: "عملك" },
  "customers.marketplace.headlinePlaceholder": { en: "Strength coach for busy people", ar: "مدرب قوة للمشغولين" },
  "customers.marketplace.showPlans": { en: "Show my active packages and prices", ar: "عرض باقاتي النشطة وأسعارها" },
  "customers.marketplace.acceptingClients": { en: "Accepting new clients", ar: "نقبل عملاء جددًا" },
  "customers.marketplace.ratingsTitle": { en: "Ratings from your clients", ar: "تقييمات عملائك" },
  "customers.marketplace.ratingsFrom_one": { en: "From {{count}} client who uses the app.", ar: "من عميل واحد يستخدم التطبيق." },
  "customers.marketplace.ratingsFrom_other": { en: "From {{count}} clients who use the app.", ar: "من {{count}} عميل يستخدمون التطبيق." },
  "customers.marketplace.ratingsFrom_zero": { ar: "لا أحد من العملاء قيّمك بعد." },
  "customers.marketplace.ratingsFrom_two": { ar: "من عميلين يستخدمان التطبيق." },
  "customers.marketplace.ratingsFrom_few": { ar: "من {{count}} عملاء يستخدمون التطبيق." },
  "customers.marketplace.ratingsFrom_many": { ar: "من {{count}} عميلًا يستخدمون التطبيق." },
  "customers.marketplace.ratingsNone": {
    en: "No ratings yet. Clients who connect the app can rate you from their membership screen.",
    ar: "لا توجد تقييمات بعد. يمكن للعملاء الذين يربطون التطبيق تقييمك من صفحة اشتراكهم.",
  },
  // Tabs, forms and messages (found by going through a trainer's screens one by one).
  "topbar.searchPlaceholder": { en: "Find a client...", ar: "اعثر على عميل..." },
  "members.memberManagement": { en: "Client Management", ar: "إدارة العملاء" },
  "members.manageAllMembers": { en: "Manage all clients, profiles and packages", ar: "إدارة جميع العملاء وملفاتهم وباقاتهم" },
  "members.mostPopularClasses": { en: "Most Popular Sessions", ar: "أكثر الجلسات شعبية" },
  "members.membershipTypes": { en: "Package Types", ar: "أنواع الباقات" },
  "members.memberGrowth": { en: "Client Growth", ar: "نمو العملاء" },
  "members.staffNotes": { en: "Private Notes", ar: "ملاحظات خاصة" },
  "customers.requests.changeTitle": { en: "Package requests", ar: "طلبات الباقات" },
  "customers.requests.approveHint": {
    en: "Approving a freeze or a cancellation opens it filled in and makes the change. For a renewal it records your answer: renew the package from the client's profile as usual, so the payment is recorded.",
    ar: "الموافقة على تجميد أو إلغاء تفتح النموذج معبّأً وتنفّذ التغيير. أما التجديد فتسجّل الموافقة ردك: جدّد الباقة من ملف العميل كالمعتاد ليُسجَّل الدفع.",
  },
  "membershipPlans.title": { en: "Package", ar: "الباقة" },
  "membershipPlans.noPlan": { en: "No package yet", ar: "بدون باقة بعد" },
  "membershipPlans.selectPlan": { en: "Package", ar: "الباقة" },
  "membershipPlans.noPlansHint": { en: "Create a package first (Packages page) so clients can be put on it.", ar: "أنشئ باقة أولاً (صفحة الباقات) ليتمكن العملاء من الاشتراك فيها." },
  "membershipPlans.pricePlaceholder": { en: "Package price", ar: "سعر الباقة" },
  "membershipPlans.changePlan": { en: "Renew or change package", ar: "تجديد الباقة أو تغييرها" },
  "membershipPlans.noCurrentEnd": { en: "No end date is recorded for this client.", ar: "لا يوجد تاريخ انتهاء مسجّل لهذا العميل." },
  "membershipPlans.save": { en: "Apply package", ar: "تطبيق الباقة" },
  "membershipPlans.applied": { en: "{{name}} is on {{plan}} until {{date}}.", ar: "{{name}} على باقة {{plan}} حتى {{date}}." },
  "membershipPlans.failed": { en: "Could not apply the package", ar: "تعذّر تطبيق الباقة" },
  "membershipPlans.loadFailed": { en: "Could not load your packages", ar: "تعذّر تحميل باقاتك" },
  "membershipPlans.planAddedFailed": { en: "The client was added, but the package could not be applied: {{message}}", ar: "تمت إضافة العميل، لكن تعذّر تطبيق الباقة: {{message}}" },
  "membershipPlans.freeNoInvoice": { en: "A free package does not create an invoice.", ar: "الباقة المجانية لا تُنشئ فاتورة." },
  "classes.manageAllClasses": { en: "Manage all sessions, schedules and bookings", ar: "إدارة جميع الجلسات والجداول والحجوزات" },
  "classes.form.info": { en: "Session Information", ar: "معلومات الجلسة" },
  "classes.form.name": { en: "Session Name", ar: "اسم الجلسة" },
  "classes.form.namePlaceholder": { en: "e.g., 1-on-1 strength", ar: "مثال: جلسة قوة فردية" },
  "classes.form.type": { en: "Session Type", ar: "نوع الجلسة" },
  "classes.form.selectType": { en: "Select session type", ar: "اختر نوع الجلسة" },
  "classes.form.descriptionPlaceholder": { en: "Describe the session, equipment needed, difficulty level...", ar: "صف الجلسة والمعدات المطلوبة ومستوى الصعوبة..." },
  "classes.form.schedule.title": { en: "Schedule Recurring Sessions", ar: "جدولة جلسات متكررة" },
  "classes.form.schedule.subtitle": { en: "Create a series of sessions in one go", ar: "أنشئ سلسلة من الجلسات دفعة واحدة" },
  "classes.form.conflictBody": { en: "You already have another session then. You can still save.", ar: "لديك جلسة أخرى في هذا الوقت. لا يزال بإمكانك الحفظ." },
  "classes.form.schedule.previewSubtitle": { en: "Sessions to create: {{count}}", ar: "عدد الجلسات التي ستُنشأ: {{count}}" },
  "classes.form.partOfSeries": { en: "This session is one of a repeating series. Only this one changes.", ar: "هذه الجلسة جزء من سلسلة متكررة. ستتغير هذه الجلسة وحدها." },
  "classes.form.schedule.more": { en: "+{{count}} more sessions", ar: "+{{count}} جلسات أخرى" },
  "billing.finance.perMemberHint": { en: "For each client active today", ar: "لكل عميل نشط اليوم" },
  "billing.finance.revenueHint": { en: "Paid in this period, VAT included", ar: "المدفوع في هذه الفترة شاملًا الضريبة" },
  "billing.finance.fromPlans": { en: "From packages", ar: "من الباقات" },
  "billing.finance.fromPlansHint": { en: "Package invoices", ar: "فواتير الباقات" },
  "billing.finance.fromOtherHint": { en: "Personal training, sessions, products", ar: "التدريب الشخصي والجلسات والمنتجات" },
  "billing.finance.fromNew": { en: "From new clients", ar: "من العملاء الجدد" },
  "billing.finance.ending": { en: "Packages about to end", ar: "باقات توشك على الانتهاء" },
  "billing.finance.endingHint": { en: "Paid by clients with 30 days or less left", ar: "دفعها عملاء بقي لهم 30 يومًا أو أقل" },
  "billing.finance.left": { en: "Clients who left", ar: "عملاء غادروا" },
  "billing.finance.leftHint": { en: "Paid by clients no longer active", ar: "دفعها عملاء لم يعودوا نشطين" },
  "billing.finance.noExpenses": { en: "Expenses belong to the whole business, so profit is hidden while a package or payment method is chosen.", ar: "المصروفات تخص النشاط كله، لذا يُخفى الربح عند اختيار باقة أو طريقة دفع." },
  "exports.reports.members.name": { en: "Clients", ar: "العملاء" },
  "exports.reports.members.description": { en: "Status, package, attendance and what each client paid in the period", ar: "الحالة والباقة والحضور وما دفعه كل عميل في الفترة" },
  "exports.reports.members.noMoney": { en: "Status, package and attendance in the period", ar: "الحالة والباقة والحضور في الفترة" },
  "exports.reports.classes.name": { en: "Sessions", ar: "الجلسات" },
  "exports.reports.classes.description": { en: "Sessions held, who came and how full they were", ar: "الجلسات التي أُقيمت ومن حضرها ومدى امتلائها" },
  "exports.reports.roster.name": { en: "Session roster", ar: "قائمة الجلسة" },
  "exports.reports.roster.description": { en: "Everyone booked on this session, how to reach them and whether they came.", ar: "كل من حجز هذه الجلسة وبيانات التواصل معه وهل حضر." },
  "exports.columns.plan": { en: "Package", ar: "الباقة" },
  "exports.columns.ends": { en: "Package ends", ar: "انتهاء الباقة" },
  "exports.columns.class": { en: "Session", ar: "الجلسة" },
  "exports.columns.classDate": { en: "Session date", ar: "تاريخ الجلسة" },
  "exports.columns.classesHeld": { en: "Sessions held", ar: "الجلسات المُقامة" },
  "exports.columns.classesCancelled": { en: "Sessions cancelled", ar: "الجلسات الملغاة" },
  "billing.client": { en: "Client", ar: "العميل" },
  "billing.classes": { en: "Group Sessions", ar: "الجلسات الجماعية" },
  "analytics.pageSubtitle": { en: "Revenue, client and attendance trends.", ar: "اتجاهات الإيرادات والعملاء والحضور." },
  "analytics.kpi.members": { en: "Active Clients", ar: "العملاء النشطون" },
  "analytics.kpi.attendance": { en: "Session Attendance", ar: "حضور الجلسات" },
  "tasks.form.types.onboarding": { en: "Client Onboarding", ar: "تهيئة عميل جديد" },
  "tasks.form.types.class_setup": { en: "Session Setup", ar: "تجهيز جلسة" },
  "tasks.form.types.member_support": { en: "Client Support", ar: "دعم العملاء" },
  "tasks.form.selectStaff": { en: "Select who does it", ar: "اختر من سينفذها" },
  "toasts.memberAdded": { en: "Client {{name}} added.", ar: "تمت إضافة العميل {{name}}." },
  "toasts.memberAddFailed": { en: "The client couldn't be added. Please try again.", ar: "تعذّرت إضافة العميل. يرجى المحاولة مرة أخرى." },
  "toasts.membersImported_one": { en: "{{count}} client added", ar: "تمت إضافة عميل واحد" },
  "toasts.membersImported_two": { ar: "تمت إضافة عميلين" },
  "toasts.membersImported_few": { ar: "تمت إضافة {{count}} عملاء" },
  "toasts.membersImported_many": { ar: "تمت إضافة {{count}} عميلًا" },
  "toasts.membersImported_other": { en: "{{count}} clients added", ar: "تمت إضافة {{count}} عميل" },
  "membershipPlans.noPlanHint": { en: "Without a package they count as an active client with no end date.", ar: "بدون باقة يُحسب عميلًا نشطًا بلا تاريخ انتهاء." },
  "members.staffNotesHint": { en: "Only you see these, here and in MTDRB Go.", ar: "تراها أنت فقط، هنا وفي MTDRB Go." },
  "toasts.memberUpdated": { en: "Client updated.", ar: "تم تحديث بيانات العميل." },
  "toasts.memberUpdateFailed": { en: "The client couldn't be updated. Please try again.", ar: "تعذّر تحديث بيانات العميل. يرجى المحاولة مرة أخرى." },
  "toasts.memberDeleteFailed": { en: "The client couldn't be deleted. Please try again.", ar: "تعذّر حذف العميل. يرجى المحاولة مرة أخرى." },
  "toasts.planNotAppliedTitle": { en: "Package not applied", ar: "لم تُطبَّق الباقة" },

  // Labels from the December 2026 translation pass.
  "members.assignTrainerForm.members_one": { en: "{{count}} active client", ar: "عميل نشط واحد" },
  "members.assignTrainerForm.members_zero": { ar: "لا عملاء نشطين" },
  "members.assignTrainerForm.members_two": { ar: "عميلان نشطان" },
  "members.assignTrainerForm.members_few": { ar: "{{count}} عملاء نشطين" },
  "members.assignTrainerForm.members_many": { ar: "{{count}} عميلًا نشطًا" },
  "members.assignTrainerForm.members_other": { en: "{{count}} active clients", ar: "{{count}} عميل نشط" },
  "classes.end.cancelBody": { en: "The session stays in your timetable, marked as cancelled, and nobody can book it.", ar: "تبقى الجلسة في جدولك وعليها أنها ملغاة، ولا يستطيع أحد حجزها." },
  "classes.end.deleteBody": { en: "The session and everything recorded on it, who booked and who came, are removed for good. To call a session off, cancel it instead.", ar: "تُحذف الجلسة وكل ما سُجّل فيها، من حجز ومن حضر، نهائيًا. إن أردت إلغاء الجلسة فاختر الإلغاء بدلًا من الحذف." },
  "classes.end.cancelTold": { en: "Their bookings are cancelled, and MTDRB Go and mtdrb.net show them that the session is off. No email or message is sent, and no payment is returned.", ar: "تُلغى حجوزاتهم، ويظهر لهم في MTDRB Go وعلى mtdrb.net أن الجلسة ملغاة. لا يُرسل إليهم بريد أو رسالة، ولا يُعاد أي مبلغ." },
  "classes.end.deleteTold": { en: "The session just disappears from their bookings: nothing tells them. Cancel it instead if it is still to come.", ar: "تختفي الجلسة من حجوزاتهم من دون أن يُخبرهم شيء بذلك. إن كانت الجلسة قادمة فألغِها بدلًا من حذفها." },
  "classes.cancelClass": { en: "Cancel Session", ar: "إلغاء الجلسة" },
  "toasts.classCancelled": { en: "Session cancelled", ar: "أُلغيت الجلسة" },
  "classes.detailsView.title": { en: "Session Details", ar: "تفاصيل الجلسة" },
  "classes.detailsView.unknownMember": { en: "Unknown client", ar: "عميل غير معروف" },
  "classes.detailsView.tabs.members": { en: "Clients", ar: "العملاء" },
  "classes.detailsView.typeLabel": { en: "Session type", ar: "نوع الجلسة" },
  "classes.assignTrainerForm.week_one": { en: "{{count}} session in the next 7 days", ar: "جلسة واحدة في الأيام السبعة القادمة" },
  "classes.assignTrainerForm.week_two": { ar: "جلستان في الأيام السبعة القادمة" },
  "classes.assignTrainerForm.week_few": { ar: "{{count}} جلسات في الأيام السبعة القادمة" },
  "classes.assignTrainerForm.week_zero": { ar: "لا جلسات في الأيام السبعة القادمة" },
  "classes.assignTrainerForm.week_many": { ar: "{{count}} جلسة في الأيام السبعة القادمة" },
  "classes.assignTrainerForm.week_other": { en: "{{count}} sessions in the next 7 days", ar: "{{count}} جلسة في الأيام السبعة القادمة" },
  "classes.settingsForm.title": { en: "Session Settings", ar: "إعدادات الجلسة" },
  "classes.settingsForm.loading": { en: "Loading session data...", ar: "جارٍ تحميل بيانات الجلسة..." },
  "classes.settingsForm.locationPlaceholder": { en: "e.g., Studio, Park, Online", ar: "مثال: الاستوديو، الحديقة، عبر الإنترنت" },
  "analytics.exportReport.reports.r1.name": { en: "Client Overview Report", ar: "تقرير نظرة عامة على العملاء" },
  "analytics.exportReport.reports.r1.description": { en: "Client activity, attendance and payments", ar: "نشاط العملاء وحضورهم ومدفوعاتهم" },
  "members.cancelForm.reasons.member_request": { en: "The client asked", ar: "بطلب من العميل" },
  "members.cancelForm.reasons.inactivity": { en: "Hasn't come for a long time", ar: "لم يحضر منذ فترة طويلة" },
  "members.cancelForm.effects.now1": { en: "The membership ends today, and they can no longer book sessions.", ar: "تنتهي العضوية اليوم ولا يمكن للعميل حجز الجلسات بعدها." },
  "members.cancelForm.effects.now2": { en: "Bookings for sessions that haven't started are cancelled.", ar: "تُلغى حجوزات الجلسات التي لم تبدأ بعد." },
  "members.cancelForm.effects.later1": { en: "The client keeps coming until {{date}}, then the membership ends.", ar: "يستمر العميل في الحضور حتى {{date}} ثم تنتهي العضوية." },
  "members.cancelForm.effects.later2": { en: "Bookings for sessions after {{date}} are cancelled.", ar: "تُلغى حجوزات الجلسات بعد {{date}}." },
  "members.lifecycle.errors.not_allowed": { en: "You can't change this client.", ar: "لا يمكنك تعديل هذا العميل." },
  "members.lifecycle.freeze.effects.door": { en: "They can't book sessions on these days.", ar: "لا يمكن حجز الجلسات في هذه الأيام." },
  "members.lifecycle.freeze.effects.classes": { en: "Their sessions on these days are given back.", ar: "تُعاد أماكنه في جلسات هذه الأيام." },
  "members.lifecycle.freeze.endNowHint": {
    en: "They can book again from today. The paid period keeps only the days they were frozen.",
    ar: "يمكنه الحجز من جديد ابتداءً من اليوم، ولا يُضاف إلى الفترة المدفوعة إلا أيام التجميد الفعلية.",
  },
  "members.lifecycle.summary.title": { en: "Why clients leave: last 90 days", ar: "لماذا يغادر العملاء: آخر 90 يومًا" },
  "members.cancelMembershipSubtitle": { en: "End this client's membership", ar: "إنهاء عضوية هذا العميل" },
  "members.importForm.empty": { en: "There are no clients in this file. The first line must be the column names, as in the template.", ar: "لا يوجد عملاء في هذا الملف. يجب أن يحتوي السطر الأول على أسماء الأعمدة كما في النموذج." },
  "members.importForm.ready_one": { en: "{{count}} client ready to import", ar: "عميل واحد جاهز للاستيراد" },
  "members.importForm.ready_two": { ar: "عميلان جاهزان للاستيراد" },
  "members.importForm.ready_few": { ar: "{{count}} عملاء جاهزون للاستيراد" },
  "members.importForm.ready_many": { ar: "{{count}} عميلًا جاهزًا للاستيراد" },
  "members.importForm.ready_other": { en: "{{count}} clients ready to import", ar: "{{count}} عميل جاهز للاستيراد" },
  "members.importForm.import_one": { en: "Import {{count}} client", ar: "استيراد عميل واحد" },
  "members.importForm.import_two": { ar: "استيراد عميلين" },
  "members.importForm.import_few": { ar: "استيراد {{count}} عملاء" },
  "members.importForm.import_many": { ar: "استيراد {{count}} عميلًا" },
  "members.importForm.import_other": { en: "Import {{count}} clients", ar: "استيراد {{count}} عميل" },
  "classes.loadError": { en: "Couldn't load sessions", ar: "تعذّر تحميل الجلسات" },
  "classes.nothingToExport": { en: "There are no sessions to export yet.", ar: "لا توجد جلسات للتصدير بعد." },
  "classes.unnamedClass": { en: "Unnamed session", ar: "جلسة بلا اسم" },
  "classes.noPlanSet": { en: "No package", ar: "بدون باقة" },
  "classes.form.conflictTitle": { en: "Scheduling conflict", ar: "تعارض في الجدول" },
  "members.analyticsLoading": { en: "Loading client analytics...", ar: "جارٍ تحميل تحليلات العملاء..." },

  // Analytics: what was held and who came.
  "classActivity.class": { en: "Session", ar: "الجلسة" },
  "classActivity.type": { en: "Session type", ar: "نوع الجلسة" },
  "classActivity.none": { en: "No sessions in this period yet.", ar: "لا توجد جلسات في هذه الفترة بعد." },
  "classActivity.held": { en: "Sessions held", ar: "الجلسات المنعقدة" },
  "classActivity.attendanceHint": { en: "Check-ins to those sessions", ar: "تسجيلات الحضور في هذه الجلسات" },
  "classActivity.average": { en: "Average per session", ar: "المتوسط لكل جلسة" },
  "classActivity.members": { en: "Clients who came", ar: "العملاء الذين حضروا" },
  "classActivity.gapHint": { en: "On average, for one client", ar: "في المتوسط للعميل الواحد" },
  "classActivity.cancelled_one": { en: "{{count}} session cancelled", ar: "أُلغيت جلسة واحدة" },
  "classActivity.cancelled_other": { en: "{{count}} sessions cancelled", ar: "أُلغيت {{count}} جلسة" },
  "classActivity.cancelled_zero": { ar: "لم تُلغَ أي جلسة" },
  "classActivity.cancelled_two": { ar: "أُلغيت جلستان" },
  "classActivity.cancelled_few": { ar: "أُلغيت {{count}} جلسات" },
  "classActivity.cancelled_many": { ar: "أُلغيت {{count}} جلسة" },
  "classActivity.busiest": { en: "Busiest sessions", ar: "الجلسات الأكثر حضورًا" },
  "classActivity.quietest": { en: "Quietest sessions", ar: "الجلسات الأقل حضورًا" },
  "classActivity.noOverbooked": { en: "No session went over its places.", ar: "لم تتجاوز أي جلسة عدد أماكنها." },
  "classActivity.types": { en: "Session types", ar: "أنواع الجلسات" },
  "classActivity.plans": { en: "By package", ar: "حسب الباقة" },
  "classActivity.sessions_one": { en: "{{count}} session", ar: "جلسة واحدة" },
  "classActivity.sessions_other": { en: "{{count}} sessions", ar: "{{count}} جلسة" },
  "classActivity.sessions_zero": { ar: "لا جلسات" },
  "classActivity.sessions_two": { ar: "جلستان" },
  "classActivity.sessions_few": { ar: "{{count}} جلسات" },
  "classActivity.sessions_many": { ar: "{{count}} جلسة" },
  "classActivity.perClass": { en: "{{value}} per session", ar: "{{value}} لكل جلسة" },

  "insightsPage.subtitle": { en: "Your sessions over the last 30 days.", ar: "جلساتك خلال آخر 30 يومًا." },
  "insightsPage.mostPopular": { en: "Most popular session", ar: "الجلسة الأكثر حضورًا" },
  "insightsPage.leastPopular": { en: "Quietest session", ar: "الجلسة الأقل حضورًا" },
  "insightsPage.nothingToSuggest": { en: "Nothing stands out. Your sessions are well attended.", ar: "لا شيء يستدعي الانتباه. الحضور في جلساتك جيد." },
  "insightsPage.classPopularity": { en: "Session popularity", ar: "الإقبال على الجلسات" },
  "insightsPage.suggestionNearCapacity": { en: "\"{{name}}\" is nearly full. Consider adding another one.", ar: "جلسة \"{{name}}\" شبه ممتلئة. فكّر في إضافة جلسة أخرى." },
  "insightsPage.suggestionLowAttendance": {
    en: "Few people come to \"{{name}}\". Consider another time, or telling more clients about it.",
    ar: "قلّة يحضرون \"{{name}}\". فكّر في موعد آخر، أو في التعريف بها أكثر.",
  },
  "insightsPage.suggestionLowFillRate": {
    en: "Less than 40% of your places are taken. Consider fewer sessions, or smaller ones.",
    ar: "أقل من 40% من أماكنك محجوزة. فكّر في عدد أقل من الجلسات، أو في جلسات أصغر.",
  },

  "analytics.report.statuses": { en: "Packages today", ar: "الباقات اليوم" },
  "analytics.report.noMembers": { en: "No clients yet.", ar: "لا يوجد عملاء بعد." },
  "analytics.report.noShows": { en: "Missed most sessions", ar: "الأكثر غيابًا عن الجلسات" },
  "analytics.report.noNoShows": { en: "Nobody missed a session they booked.", ar: "لم يتغيب أحد عن جلسة حجزها." },
  "analytics.report.perMember": { en: "Per active client", ar: "لكل عميل نشط" },
  "analytics.report.byPlan": { en: "By package", ar: "حسب الباقة" },
  "analytics.report.ofAll_one": { en: "of {{count}} on record", ar: "من عميل واحد مسجّل" },
  "analytics.report.ofAll_two": { ar: "من عميلين مسجّلين" },

  // Leads and promo codes.
  "leads.subtitle": {
    en: "People who asked about training with you and are not clients yet. Write down who asked, get back to them, and see where they hear about you.",
    ar: "من سألوا عن التدريب معك ولم يصبحوا عملاء بعد. سجّل من سأل، وتواصل معه، واعرف من أين يسمعون عنك.",
  },
  "leads.fields.plan": { en: "Package they want", ar: "الباقة التي يريدها" },
  "leads.whatsapp": {
    en: "Hi {{name}}, this is {{business}}. Thank you for asking about training. When would you like to start?",
    ar: "مرحبًا {{name}}، معك {{business}}. شكرًا على سؤالك عن التدريب. متى يناسبك أن نبدأ؟",
  },
  "leads.whatsappShort": {
    en: "Hi {{name}}, thank you for asking about training. When would you like to start?",
    ar: "مرحبًا {{name}}، شكرًا على سؤالك عن التدريب. متى يناسبك أن نبدأ؟",
  },
  "leads.openMember": { en: "Open the client", ar: "فتح ملف العميل" },
  "toasts.leadJoined": { en: "{{name}} is a client now. You can add a package at any time.", ar: "أصبح {{name}} عميلًا. يمكنك إضافة باقة في أي وقت." },
  "promoCodes.subtitle": {
    en: "Discounts on your own packages. Type the code when you sell a package; clients can send it from MTDRB Go when they ask to join or renew.",
    ar: "خصومات على باقاتك أنت. اكتب الرمز عند بيع باقة، ويمكن للعملاء إرساله من MTDRB Go عند طلب الانضمام أو التجديد.",
  },
  "promoCodes.allPlans": { en: "Every package", ar: "كل الباقات" },
  "promoCodes.somePlans": { en: "Only some packages", ar: "باقات محددة فقط" },
  "promoCodes.choosePlans": { en: "Choose the packages it is for.", ar: "اختر الباقات التي يشملها الرمز." },
  "promoCodes.newOnly": { en: "new clients only", ar: "للعملاء الجدد فقط" },
  "promoCodes.deskOnly": { en: "not in the app", ar: "ليس في التطبيق" },
  "promoCodes.deletedMember": { en: "Deleted client", ar: "عميل محذوف" },
  "promoCodes.fields.plans": { en: "Which packages", ar: "الباقات المشمولة" },
  "promoCodes.fields.newOnly": { en: "New clients only", ar: "للعملاء الجدد فقط" },
  "promoCodes.fields.inApp": { en: "Clients can use it in MTDRB Go", ar: "يمكن للعملاء استخدامه في MTDRB Go" },
  "promoCodes.errors.promo_plan": { en: "This code is not for this package.", ar: "هذا الرمز لا يشمل هذه الباقة." },
  "promoCodes.errors.promo_plan_first": { en: "Choose a package first.", ar: "اختر باقة أولًا." },
  "promoCodes.errors.promo_new_only": { en: "This code is only for new clients.", ar: "هذا الرمز للعملاء الجدد فقط." },

  // The class roster and member activity.
  "classes.roster.warnings.frozen": { en: "Package frozen", ar: "الباقة مجمّدة" },
  "bookingRules.sections.cancelling": { en: "Late cancellations and missed sessions", ar: "الإلغاء المتأخر والغياب" },
  "bookingRules.openDays.hint": { en: "How early a session can be booked.", ar: "أبكر موعد يمكن فيه حجز الجلسة." },
  "bookingRules.closeHours.hint": { en: "How late a session can still be booked.", ar: "آخر موعد يمكن فيه حجز الجلسة." },
  "bookingRules.perDay.label": { en: "Sessions a day, per client", ar: "جلسات العميل في اليوم" },
  "bookingRules.waitlist": { en: "Clients can join the waitlist of a full group session", ar: "يمكن للعملاء الانضمام إلى قائمة انتظار الجلسة الجماعية الممتلئة" },
  "bookingRules.waitlistMax.hint": { en: "The most people who can wait for one session.", ar: "أكثر عدد ينتظر جلسة واحدة." },
  "bookingRules.strikeLimit.hint": { en: "Late cancellations and missed sessions together. 0 means never.", ar: "مجموع الإلغاءات المتأخرة والغياب. 0 يعني أبدًا." },
  "bookingRules.subtitle": {
    en: "For clients who book for themselves, in the app or on the web. You can always book, cancel and move people yourself. 0 means no limit.",
    ar: "للعملاء الذين يحجزون بأنفسهم من التطبيق أو الموقع. يمكنك دائمًا الحجز والإلغاء والنقل بنفسك. القيمة 0 تعني بلا حد.",
  },
  "classes.settingsForm.rules": { en: "Booking rules for this session", ar: "قواعد الحجز لهذه الجلسة" },
  "classes.roster.rulesDesk": { en: "You aren't held to these yourself.", ar: "لا تُلزمك هذه القواعد أنت." },
  "classes.roster.addMember": { en: "Add a client", ar: "إضافة عميل" },
  "classes.roster.membershipNotCurrent": { en: "Package not current", ar: "الباقة غير سارية" },
  "classes.roster.warnings.expired": { en: "Package expired", ar: "الباقة منتهية" },
  "classes.roster.warnings.not_active": { en: "Package not active", ar: "الباقة غير نشطة" },
  "classes.roster.waitlistHint": { en: "When a place comes free, the next person with a current package gets it automatically.", ar: "عندما يتوفر مكان، يحصل عليه تلقائيًا الشخص التالي صاحب الباقة السارية." },
  "classes.roster.classCancelled": { en: "This session is cancelled, so its roster can no longer be changed.", ar: "هذه الجلسة ملغاة، لذا لا يمكن تغيير قائمة حضورها." },
  "toasts.rosterErrors.class_cancelled": { en: "This session is cancelled.", ar: "هذه الجلسة ملغاة." },
  "toasts.rosterErrors.class_ended": { en: "This session is over.", ar: "انتهت هذه الجلسة." },
  "toasts.rosterErrors.class_started": { en: "This session has started, so the waitlist is closed.", ar: "بدأت الجلسة، لذا أُغلقت قائمة الانتظار." },
  "toasts.rosterErrors.too_early": { en: "Check-in opens 12 hours before the session.", ar: "يبدأ تسجيل الحضور قبل الجلسة بـ 12 ساعة." },
  "toasts.rosterErrors.not_started": { en: "The session hasn't started, so nobody can be a no-show yet.", ar: "لم تبدأ الجلسة بعد، فلا يمكن تسجيل عدم الحضور." },
  "toasts.rosterErrors.nobody_waiting": { en: "Nobody with a current package is waiting.", ar: "لا يوجد في الانتظار من لديه باقة سارية." },
  "members.activity.found_one": { en: "{{count}} client", ar: "عميل واحد" },
  "members.activity.found_two": { ar: "عميلان" },
  "members.activity.found_zero": { ar: "لا عملاء" },
  "members.activity.found_few": { ar: "{{count}} عملاء" },
  "members.activity.found_many": { ar: "{{count}} عميلًا" },
  "members.activity.found_other": { en: "{{count}} clients", ar: "{{count}} عميل" },
  "members.activity.planFilter": { en: "Package", ar: "الباقة" },
  "members.activity.allPlans": { en: "All packages", ar: "كل الباقات" },
  "members.activity.filtersFailed": { en: "Packages couldn't be loaded.", ar: "تعذّر تحميل الباقات." },
  "members.activity.lists.lapsed": { en: "Package ended", ar: "انتهت الباقة" },
  "members.whatsapp.buttons.expired": { en: "WhatsApp: package ended", ar: "واتساب: انتهت الباقة" },
  "members.whatsapp.expiry_one": { en: "Hi {{name}}, this is {{gym}}. Your package ends in {{count}} day. Would you like to renew it?", ar: "مرحبًا {{name}}، معك {{gym}}. تنتهي باقتك خلال يوم واحد. هل ترغب في التجديد؟" },
  "members.whatsapp.expiry_two": { ar: "مرحبًا {{name}}، معك {{gym}}. تنتهي باقتك خلال يومين. هل ترغب في التجديد؟" },
  "members.whatsapp.expiry_few": { ar: "مرحبًا {{name}}، معك {{gym}}. تنتهي باقتك خلال {{count}} أيام. هل ترغب في التجديد؟" },
  "members.whatsapp.expiry_many": { ar: "مرحبًا {{name}}، معك {{gym}}. تنتهي باقتك خلال {{count}} يومًا. هل ترغب في التجديد؟" },
  "members.whatsapp.expiry_other": { en: "Hi {{name}}, this is {{gym}}. Your package ends in {{count}} days. Would you like to renew it?", ar: "مرحبًا {{name}}، معك {{gym}}. تنتهي باقتك خلال {{count}} يوم. هل ترغب في التجديد؟" },
  "members.whatsapp.expiryToday": { en: "Hi {{name}}, this is {{gym}}. Today is the last day of your package. Would you like to renew it?", ar: "مرحبًا {{name}}، معك {{gym}}. اليوم هو آخر يوم في باقتك. هل ترغب في التجديد؟" },
  "members.whatsapp.expired": { en: "Hi {{name}}, this is {{gym}}. Your package has ended. Would you like to come back?", ar: "مرحبًا {{name}}، معك {{gym}}. انتهت باقتك. هل ترغب في العودة؟" },
  "dashboard.attention.lists.lapsed": { en: "Package ended", ar: "انتهت الباقة" },
  "dashboard.attention.noVisits": { en: "No visits have been recorded in the last 14 days, so nobody is flagged for staying away. Check clients in on a session roster, or log their training, to use this.", ar: "لم تُسجَّل أي زيارة خلال آخر 14 يومًا، لذا لا يُشار إلى غياب أحد. سجّل حضور العملاء من قائمة الجلسة أو سجّل تدريبهم لاستخدام هذه الميزة." },
};

const LANGUAGES = ["en", "ar"] as const;
type Language = (typeof LANGUAGES)[number];

// What each key said before the trainer words went on, per language.
const originals: Partial<Record<Language, Map<string, string>>> = {};
let current: BusinessKind = "gym";

function overlay(lng: Language): void {
  // Arabic is fetched the first time it is needed; the "loaded" listener below covers it.
  if (!i18n.hasResourceBundle(lng, "translation")) return;
  const saved = originals[lng] ?? new Map<string, string>();
  for (const [path, words] of Object.entries(TRAINER_WORDING)) {
    const text = words[lng];
    if (text === undefined) continue;
    if (!saved.has(path)) {
      const original = i18n.getResource(lng, "translation", path);
      if (typeof original !== "string") continue;
      saved.set(path, original);
    }
    i18n.addResource(lng, "translation", path, text, { silent: true });
  }
  originals[lng] = saved;
}

function restore(lng: Language): void {
  const saved = originals[lng];
  if (!saved) return;
  for (const [path, original] of saved) i18n.addResource(lng, "translation", path, original, { silent: true });
  delete originals[lng];
}

/** Lays the trainer words over the dashboard's text, or takes them off, and redraws the screens. */
export function applyBusinessWording(kind: BusinessKind): void {
  if (kind === current) return;
  current = kind;
  for (const lng of LANGUAGES) (kind === "trainer" ? overlay : restore)(lng);
  redrawTranslations();
}

/**
 * Redraws every useTranslation() with the words now in place (they all redraw on this
 * event). A screen drawn just before the words changed may not be listening yet, since
 * React starts its listener after the screen is painted, so AuthProvider calls this
 * again once the change has reached the screen.
 */
export function redrawTranslations(): void {
  i18n.emit("languageChanged", i18n.language);
}

export function currentBusinessWording(): BusinessKind {
  return current;
}

i18n.on("loaded", (loaded: Record<string, unknown>) => {
  if (current !== "trainer") return;
  for (const lng of LANGUAGES) if (loaded && lng in loaded) overlay(lng);
});
