import React, { useState, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { FiShield, FiFileText, FiRefreshCw, FiArrowLeft, FiHelpCircle } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import LanguageSwitcher from "../components/LanguageSwitcher";

interface LegalProps {
  initialTab?: "terms" | "privacy" | "refund";
}

const Legal: React.FC<LegalProps> = ({ initialTab = "terms" }) => {
  const { i18n } = useTranslation();
  const location = useLocation();
  const [activeTab, setActiveTab] = useState<"terms" | "privacy" | "refund">(initialTab);

  // Sync tab if route changes (e.g. clicking a link for privacy from terms page)
  useEffect(() => {
    if (location.pathname.includes("privacy")) {
      setActiveTab("privacy");
    } else if (location.pathname.includes("refund")) {
      setActiveTab("refund");
    } else {
      setActiveTab("terms");
    }
  }, [location.pathname]);

  const isArabic = i18n.language === "ar";

  const tabs = [
    {
      id: "terms" as const,
      name: isArabic ? "شروط الخدمة" : "Terms of Service",
      icon: FiFileText,
    },
    {
      id: "privacy" as const,
      name: isArabic ? "سياسة الخصوصية" : "Privacy Policy",
      icon: FiShield,
    },
    {
      id: "refund" as const,
      name: isArabic ? "سياسة الاسترجاع والإلغاء" : "Refund & Cancellation",
      icon: FiRefreshCw,
    },
  ];

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 transition-colors duration-300">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-150 dark:border-gray-800 transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-x-4 sm:gap-x-8">
            <Link
              to="/"
              className="flex items-center gap-x-2 text-xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 dark:from-blue-400 dark:to-indigo-400 bg-clip-text text-transparent"
            >
              <span>MTDRB / إدارة</span>
            </Link>
            <Link
              to="/signup"
              className="text-sm text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white flex items-center gap-x-1"
            >
              <FiArrowLeft className="w-4 h-4 rtl:rotate-180" />
              <span>{isArabic ? "العودة للتسجيل" : "Back to Sign Up"}</span>
            </Link>
          </div>
          <div className="flex items-center gap-x-4">
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="flex flex-col lg:flex-row gap-8">
          {/* Sidebar Menu */}
          <aside className="w-full lg:w-64 shrink-0">
            <div className="bg-white dark:bg-gray-800 rounded-3xl p-4 border border-gray-150 dark:border-gray-700 shadow-sm space-y-1">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`w-full flex items-center text-start gap-x-3 px-4 py-3.5 rounded-2xl text-sm font-medium transition-all ${
                      isActive
                        ? "bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400"
                        : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-gray-50 dark:hover:bg-gray-700/50"
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span>{tab.name}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-6 p-5 bg-blue-50/50 dark:bg-blue-900/10 rounded-3xl border border-blue-100/50 dark:border-blue-900/30">
              <div className="flex items-center gap-x-2 text-blue-600 dark:text-blue-400 mb-2">
                <FiHelpCircle className="w-5 h-5 shrink-0" />
                <span className="font-semibold text-sm">{isArabic ? "هل تحتاج لمساعدة؟" : "Need help?"}</span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                {isArabic
                  ? "إذا كان لديك أي أسئلة قانونية بخصوص شروطنا أو سياسة الخصوصية، يرجى التواصل مع فريق الدعم القانوني لدينا."
                  : "If you have any legal questions regarding our terms or privacy policy, please contact our legal support team."}
              </p>
              <a
                href="mailto:legal@mtdrb.net"
                className="mt-3 block text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                legal@mtdrb.net
              </a>
            </div>
          </aside>

          {/* Policy Right Content */}
          <div className="flex-1 bg-white dark:bg-gray-800 rounded-3xl p-6 sm:p-10 border border-gray-150 dark:border-gray-700 shadow-sm">
            {activeTab === "terms" && (
              <article className="prose dark:prose-invert max-w-none space-y-6">
                <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white">
                  {isArabic ? "شروط الخدمة والأحكام" : "Terms of Service"}
                </h1>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {isArabic ? "آخر تحديث: 2 يناير 2027" : "Last updated: January 2, 2027"}
                </p>

                <div className="space-y-4 text-gray-600 dark:text-gray-300 leading-relaxed text-sm">
                  <p>
                    {isArabic
                      ? "مرحبًا بكم في منصة إدارة / MTDRB (المشار إليها بـ \"المنصة\" أو \"الخدمة\"). باستخدامك لخدماتنا أو تسجيل حساب جديد، فإنك توافق على الالتزام الكامل بهذه الشروط والأحكام. تُشغَّل المنصة بواسطة شركة MTDRB المؤسسة في مملكة البحرين (\"MTDRB\" أو \"نحن\")."
                      : "Welcome to MTDRB / Idara (the \"Platform\" or \"Service\"). By using our services or creating an account, you agree to comply with and be bound by these Terms of Service. The Platform is operated by MTDRB, a company established in the Kingdom of Bahrain (\"MTDRB\", \"we\", \"us\")."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "1. أهلية الاستخدام وتفويض الحساب" : "1. Account Registration & Eligibility"}
                  </h2>
                  <p>
                    {isArabic
                      ? "يجب أن تكون ممثلاً رسميًا ومخولاً بالكامل لكيان تجاري مسجل (نادي رياضي، استوديو لياقة بدنية، أو مدرب مستقل) لإنشاء حساب عمل. يجب تقديم معلومات دقيقة وحديثة أثناء عملية التسجيل."
                      : "You must be a legally registered business entity (gym, fitness studio, or independent trainer) in your jurisdiction to create an organization workspace. You represent that all information provided during signup is accurate and up to date."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "2. عزل البيانات وملكية الحساب المشترك" : "2. Tenant Isolation & Data Ownership"}
                  </h2>
                  <p>
                    {isArabic
                      ? "نحن نستخدم هياكل عزل صارمة وقواعد أمنية على مستوى قاعدة البيانات (Row Level Security) لضمان فصل بيانات المشتركين بشكل كامل. تظل صالتك الرياضية هي المالك الحصري لكافة بيانات عملائك وأعضائك ومدربيك."
                      : "We utilize strict database-level Row Level Security (RLS) to guarantee complete data isolation between workspaces. Your organization retains full and exclusive ownership of all member profile data, trainer schedules, and financial transactions."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "3. شروط الاشتراك والفوترة" : "3. Fees, Subscriptions & Billing"}
                  </h2>
                  <p>
                    {isArabic
                      ? "تُشترى الاشتراكات من تطبيق MTDRB Go وتُفوترها Apple عبر App Store بعملتك المحلية، وتُحصّل Apple الضرائب المطبقة. تبدأ كل باقة، شهرية كانت أو سنوية، بسبعة أيام مجانية لمن يشترك فيها أول مرة، وتُحصَّل أول دفعة عند انتهائها ما لم تُلغِ قبل ذلك بـ24 ساعة على الأقل. وبعدها تُحصَّل الرسوم مقدمًا وتتجدد تلقائيًا ما لم تُلغَ من إعدادات حساب Apple قبل 24 ساعة على الأقل من نهاية الفترة الحالية."
                      : "Subscriptions are bought in the MTDRB Go app and billed by Apple through the App Store, in your local currency; Apple calculates and collects applicable taxes. Each plan, monthly or yearly, starts with 7 free days the first time you subscribe to it; the first payment is taken when they end, unless you cancel at least 24 hours before. After that, fees are payable in advance and renew automatically unless cancelled in your Apple Account settings at least 24 hours before the end of the current period."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "4. اتفاقية مستوى الخدمة (SLA)" : "4. Service Level Agreement (SLA)"}
                  </h2>
                  <p>
                    {isArabic
                      ? "نسعى جاهدين للحفاظ على توفر الخدمة بنسبة لا تقل عن 99.9%. لا نتحمل المسؤولية عن أي انقطاع ناجم عن ظروف خارجة عن إرادتنا أو عمليات الصيانة الدورية المجدولة والتي سنقوم بالتنويه عنها مسبقًا."
                      : "We endeavor to maintain a service availability uptime of 99.9%. We are not liable for service interruptions caused by factors outside our reasonable control or scheduled maintenance windows, which will be announced in advance."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "5. الضرائب على فواتيرك" : "5. Sales Tax on Your Own Invoices"}
                  </h2>
                  <p>
                    {isArabic
                      ? "تساعدك المنصة على تسجيل ضريبة المبيعات (ضريبة القيمة المضافة أو غيرها) واحتسابها وفق النسب التي تحددها أنت في إعدادات النادي. النسب المقترحة عند اختيار الدولة هي للاسترشاد فقط وليست استشارة ضريبية. أنت المسؤول عن صحة النسب وعن إقراراتك الضريبية والتزاماتك أمام الجهات المختصة."
                      : "The Platform helps you record and calculate sales tax (VAT, GST or similar) at the rates you set in your gym settings. Rates suggested when you choose a country are a starting point only and are not tax advice. You are responsible for the correctness of the rates you configure, for your tax filings, and for your obligations to the tax authorities where you operate."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "6. حذف الحساب" : "6. Deleting Your Account"}
                  </h2>
                  <p>
                    {isArabic
                      ? "ما دام اشتراك النادي سارياً، يمكن لمسؤول النادي تنزيل بيانات ناديه وحذف النادي نهائياً من الإعدادات ← البيانات والخصوصية على هذا الموقع. وتُغلق لوحة التحكم بعد انتهاء الاشتراك، فنزّل ما تحتاج إليه قبل ذلك، ويبقى بإمكان المسؤول حذف النادي في أي وقت من تطبيق MTDRB Go ← الحساب ← حذف الحساب. يحذف ذلك بيانات النادي والملفات المرفوعة وحسابات الموظفين المرتبطة بهذا النادي وحده، ولا يمكن التراجع عنه. ولا يُلغي الحذف اشتراك App Store: ألغِه أولاً من إعدادات حساب Apple حتى لا يتجدد. وتتولى Apple الاسترداد (راجع سياسة الاسترجاع والإلغاء)."
                      : "While the gym's plan is active, a gym admin can download the gym's data and permanently delete the gym from Settings → Data & privacy on this website. Once the plan has ended the dashboard is closed, so download what you need before then; the admin can still delete the gym at any time in MTDRB Go → Account → Delete account. Deleting removes the gym's data, uploaded files and the accounts of staff who belong to no other gym, and cannot be undone. Deleting does not cancel an App Store subscription: cancel it first in your Apple Account settings so it doesn't renew. Refunds are made by Apple (see Refund & Cancellation)."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "7. ما تشاركه مع الآخرين" : "7. What You Share With Others"}
                  </h2>
                  <p>
                    {isArabic
                      ? "تبقى الوصفات والمنشورات التي تشاركها في MTDRB Go ملكًا لك، وتسمح لنا بعرضها على الآخرين، وتسمح لهم بحفظ الوصفة واستخدامها لأنفسهم، مجانًا. شارك ما هو لك أو ما يحق لك مشاركته فقط، ولا تنسخ من كتاب أو موقع، ولا تضع إعلانات أو بيانات تواصل أو ما يسيء إلى الآخرين. يمكنك سحب الوصفة في أي وقت، وتبقى النسخ التي حفظها الآخرون لديهم. لا نتسامح مع المحتوى المسيء: يمكن لأي شخص الإبلاغ عنه من التطبيق، ونراجع البلاغات خلال يوم، وقد نخفي المحتوى أو نوقف صاحبه عن المشاركة. أرقام الوصفات تقديرات كتبها أشخاص آخرون، وليست نصيحة طبية أو غذائية، فتحقق من المكونات إن كانت لديك حساسية."
                      : "Recipes and posts you share in MTDRB Go stay yours. You let us show them to others, and you let others save and use a recipe for themselves, free of charge. Share only what is yours or what you have the right to share: nothing copied from a book or a website, no adverts, no contact details and nothing that hurts others. You can take a recipe back at any time; copies people already saved stay with them. We do not tolerate objectionable content: anyone can report it in the app, we look at reports within a day, and we may hide the content or stop its author sharing. A recipe's figures are estimates written by other people, not medical or dietary advice; check the ingredients yourself if you have an allergy."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "8. القانون المعمول به" : "8. Governing Law"}
                  </h2>
                  <p>
                    {isArabic
                      ? "تخضع هذه الشروط وتفسر وفقًا للقوانين المعمول بها في مملكة البحرين. وتختص محاكم مملكة البحرين بشكل حصري بأي نزاع ينشأ عنها."
                      : "These Terms shall be governed by and construed in accordance with the laws of the Kingdom of Bahrain. Any disputes arising under these terms shall be subject to the exclusive jurisdiction of the courts of the Kingdom of Bahrain."}
                  </p>
                </div>
              </article>
            )}

            {activeTab === "privacy" && (
              <article className="prose dark:prose-invert max-w-none space-y-6">
                <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white">
                  {isArabic ? "سياسة الخصوصية وحماية البيانات" : "Privacy Policy"}
                </h1>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {isArabic ? "آخر تحديث: 2 يناير 2027" : "Last updated: January 2, 2027"}
                </p>

                <div className="space-y-4 text-gray-600 dark:text-gray-300 leading-relaxed text-sm">
                  <p>
                    {isArabic
                      ? "نحن نولي خصوصية بياناتكم وأمن معلومات أعضائكم أهمية قصوى. توضح هذه السياسة كيفية جمع البيانات، استخدامها، وحمايتها داخل منصة إدارة. تقدّم المنصة شركة MTDRB المؤسسة في مملكة البحرين."
                      : "We are committed to protecting the privacy of your business data and your members' information. This Privacy Policy details how we collect, process, and protect information within the MTDRB application. The Platform is provided by MTDRB, a company established in the Kingdom of Bahrain."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "1. البيانات التي نجمعها" : "1. Information We Collect"}
                  </h2>
                  <p>
                    {isArabic
                      ? "نحن نجمع البيانات اللازمة لإدارة حساب الصالة الرياضية الخاص بك، ويشمل ذلك: الاسم والبريد الإلكتروني للقرارات الفنية، معلومات الفواتير والمدفوعات، وسجلات حضور واشتراكات الأعضاء التي تدخلها في النظام."
                      : "We collect information necessary to manage your workspace and process transactions: administrator contact info, gym branch profiles, trainer schedules, and member records (including check-ins, subscription statuses, and basic profile info)."}
                  </p>
                  <p>
                    {isArabic
                      ? "صفحتك وإدراجك في السوق: ما تعرضه فيهما، مثل اسم نشاطك وصوره وأسعاره ورقم واتساب أو اسم حساب Instagram، يمكن لأي شخص الاطلاع عليه إلى أن توقفه."
                      : "Your page and your marketplace listing: what you show there, such as your business's name, photos and prices, a WhatsApp number or an Instagram name, can be seen by anybody until you switch it off."}
                  </p>
                  <p>
                    {isArabic
                      ? "تقارير الأعطال: عندما يتعطل شيء لديك في هذا الموقع أو في تطبيق MTDRB Go، كأن تتوقف صفحة عن العمل أو يتعذر إتمام عملية شراء، يصلنا ما تعطل كي نصلحه: الخطأ والصفحة التي حدث فيها والإصدار ونظام جهازك أو متصفحك ولغتك. لا نربط ذلك بحسابك، وتُحذف قبل الإرسال عناوين البريد الإلكتروني والأرقام الطويلة وكل نص مقتبس ليس اسمًا في برمجتنا، لأنها قد تكون عنك. ولمنع البلاغات الزائفة نحتفظ بصيغة مرمّزة من عنوانك على الإنترنت نحو يومين. ويُحذف العطل الذي لم يواجهه أحد منذ 180 يومًا."
                      : "Error reports: when something on this website or in the MTDRB Go app fails for you, for example a page stops working or a purchase cannot be completed, we are told what failed so that we can fix it: the error, the page it happened on, the version, your device's or browser's system and your language. We do not tie it to your account, and email addresses, long numbers and quoted text that is not a name in our own code are taken out before it is sent, because they could be about you. To keep out false reports we keep a scrambled form of your internet address for about two days. A problem nobody has met for 180 days is deleted."}
                  </p>
                  <p>
                    {isArabic
                      ? "الإشعارات على الهاتف: إذا سمحت بها أنت أو طاقمك في تطبيق MTDRB Go نحتفظ برمز الإشعارات الخاص بذلك الهاتف (العنوان الذي تمنحه له Expo وApple لهذا الغرض)، ولغته ومنطقته الزمنية، وإصدار التطبيق، والأنواع التي أُوقفت، وتوصل Expo وApple الإشعارات نيابةً عنا. ونحذف الرمز عندما يسجّل صاحب الهاتف الخروج عليه أو يُحذف حسابه أو يتعذّر الوصول إلى الهاتف، وإلا فبعد تسعة أشهر من آخر مرة فُتح فيها التطبيق عليه والإشعارات مفعّلة."
                      : "Notifications on a phone: if you or your staff allow them in the MTDRB Go app, we keep that phone's notification token (the address Expo and Apple give it for this), its language and time zone, the app's version and which kinds were switched off, and Expo and Apple deliver the notifications for us. We delete the token when that person signs out on the phone, when their account is deleted or when the phone can no longer be reached, and otherwise nine months after the app was last opened there with notifications on."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "2. استخدام ومعالجة البيانات" : "2. How We Process Your Data"}
                  </h2>
                  <p>
                    {isArabic
                      ? "تُستخدم البيانات فقط لتقديم خدمات لوحة التحكم والتحليلات وإدارة الفروع والفواتير. لا نقوم إطلاقًا ببيع بيانات عملائك أو استخدامها لأغراض إعلانية خاصة بنا أو بأطراف ثالثة."
                      : "Your data is processed strictly to provide the core administrative features, automated billing pipelines, and analytics metrics of your dashboard. We do not sell, rent, or distribute your client databases to any advertising networks or third parties."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "3. أمن وحفظ البيانات" : "3. Security & Multi-Tenant Isolation"}
                  </h2>
                  <p>
                    {isArabic
                      ? "نحن نطبق إجراءات أمنية متكاملة تشمل التشفير عند النقل وعند الحفظ، إضافة لعزل البيانات التام على مستوى قاعدة البيانات (Row-Level Security) لمنع تسريب أي معلومات بين المشتركين في المنصة."
                      : "All information is encrypted in transit using SSL/TLS and at rest using database encryption. Our database configuration enforces strict row-level security (RLS) to ensure that no workspace can ever access or leak records belonging to another tenant."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "4. الامتثال للأنظمة الإقليمية" : "4. Regulatory Compliance"}
                  </h2>
                  <p>
                    {isArabic
                      ? "نبني المنصة لتدعم التزامات أصحاب الصالات بموجب قوانين حماية البيانات مثل قانون حماية البيانات الشخصية في مملكة البحرين (القانون رقم 30 لسنة 2018) واللائحة الأوروبية والبريطانية العامة لحماية البيانات وما يماثلها. يمكن لمسؤول النادي تصدير بيانات ناديه من الإعدادات ← البيانات والخصوصية ما دام اشتراك النادي سارياً، وحذف النادي في أي وقت من تطبيق MTDRB Go ← الحساب. وإذا كان حسابك شخصيًا، فيمكنك الأمران في أي وقت من حسابي ← الحساب."
                      : "We build the Platform to support gym owners' obligations under data protection laws such as Bahrain's Personal Data Protection Law (Law No. 30 of 2018), the EU and UK GDPR and similar laws. A gym admin can export the gym's data from Settings → Data & privacy while the gym's plan is active, and can delete the gym at any time in MTDRB Go → Account. If yours is a personal account, you can do both at any time from My account → Account."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "5. مزودو الخدمة الذين نستعين بهم" : "5. Service Providers We Use"}
                  </h2>
                  <p>
                    {isArabic
                      ? "نستعين بالجهات التالية لتشغيل المنصة، وهي تعالج البيانات نيابةً عنا: Supabase (قاعدة البيانات والمصادقة وتخزين الملفات)، وVercel (استضافة التطبيق)، وApple (مشتريات اشتراكك عبر App Store، وهي البائع ولا نطّلع على بيانات بطاقتك)، وRevenueCat (التي تؤكد لنا تلك المشتريات)، وResend (إرسال البريد الإلكتروني، ومنه التذكيرات التي تطلب إرسالها إلى أعضائك)، وExpo (توصيل الإشعارات إلى الهواتف عبر Apple)، وCloudflare Turnstile (الحماية من البرمجيات الآلية في نماذج التسجيل والدخول)، وSentry (تقارير الأخطاء الفنية، إن كانت مفعّلة). لا تعالج المنصة مدفوعات بطاقات أعضاء ناديك؛ فأنت من تسجّل مدفوعاتهم فيها. ويمكن للمدرب الشخصي أيضًا ربط تطبيق الذكاء الاصطناعي الخاص به، مثل ChatGPT أو Claude. وهذا اختيار المدرب، والشركة المطوّرة تعمل لصالحه لا لصالحنا، ويصلها الاسم الأول للعملاء وجلساتهم وبرامجهم كما يوضح القسم 9."
                      : "We use the following providers to run the Platform; they process data on our behalf: Supabase (database, authentication and file storage), Vercel (hosting of the application), Apple (App Store purchases of your MTDRB subscription - Apple is the seller and we never see your card details), RevenueCat (which confirms those purchases to us), Resend (sending email, including the reminders you have us send your members), Expo (delivering notifications to phones, through Apple), Cloudflare Turnstile (bot protection on the sign-up and sign-in forms) and, if enabled, Sentry (technical error reports). The Platform does not process your members' card payments; you record their payments in it. A personal trainer can also connect their own AI app, such as ChatGPT or Claude. That is the trainer's choice and its maker works for them, not for us: it receives clients' first names, sessions and programmes as section 9 describes."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "6. أدوار الأطراف والمسؤوليات" : "6. Roles & Responsibilities"}
                  </h2>
                  <p>
                    {isArabic
                      ? "بالنسبة لبيانات أعضاء ناديك، يحدد ناديك سبب استخدامها وكيفه (المتحكم في البيانات)، ونعالجها نحن نيابةً عنك (المعالج) لتقديم الخدمة فقط. وأنت مسؤول عن وجود أساس نظامي لجمعها وعن إبلاغ أعضائك والرد على طلباتهم. وللمساعدة في ذلك، تتيح لك الإعدادات ← البيانات والخصوصية تنزيل كل ما يخص عضواً بعينه وكل بيانات ناديك."
                      : "For the information about your members, your gym decides why and how it is used (the \"controller\") and we process it on your behalf (the \"processor\") only to provide the service. You are responsible for having a lawful basis to collect it, for informing your members, and for answering their requests. To help, Settings → Data & privacy lets you download everything held about a specific member and all of your gym's data."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "7. الحذف والاحتفاظ بالبيانات" : "7. Deletion & Retention"}
                  </h2>
                  <p>
                    {isArabic
                      ? "عند حذف النادي نهائياً تُحذف بياناته والملفات المرفوعة وحسابات الموظفين المرتبطة به وحده من أنظمتنا. لا يُلغي الحذفُ اشتراكَ App Store، فألغِه من إعدادات حساب Apple. نحتفظ فقط بسجل مجهول يفيد بحدوث الحذف (التاريخ وأعداد ما أُزيل)، وتحتفظ Apple بسجلات الدفع بالقدر الذي يوجبه القانون. قد تبقى نسخ من البيانات في النسخ الاحتياطية المشفّرة لدى مزود قاعدة البيانات لفترة محدودة إلى أن تنتهي صلاحيتها."
                      : "When a gym is permanently deleted, its data, uploaded files and the accounts of staff who belong to no other gym are removed from our systems. Deleting does not cancel an App Store subscription: cancel it in your Apple Account settings. We keep only an anonymous record that a deletion took place (date and counts of what was removed), and Apple keeps payment records as the law requires. Copies may remain in our database provider's encrypted backups for a limited period until they expire."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "8. ملفات تعريف الارتباط والتخزين في المتصفح" : "8. Cookies & Browser Storage"}
                  </h2>
                  <p>
                    {isArabic
                      ? "تستخدم المنصة تخزيناً في المتصفح لازماً لتشغيل الخدمة: جلسة تسجيل الدخول وتفضيلات اللغة والمظهر، وسجلاً مؤقتاً لوسوم الحملة الإعلانية (UTM) للرابط الذي وصلت منه يُحفظ طوال جلسة المتصفح فقط، وعلامة بأنك فتحت صفحة نادٍ أو مدرب أو دعوة اليوم كي لا نعدّ زيارتك مرتين، ورمز الدعوة التي بدأت بقبولها ليوم واحد على الأكثر كي تعود إليها بعد تسجيل الدخول، وقائمة بالأعطال التي أُبلغنا بها اليوم كي لا يتكرر البلاغ نفسه. لا نستخدم ملفات تعريف ارتباط إعلانية. قد تضع Cloudflare ملفاتها الخاصة بالقدر اللازم للأمان. وإذا تغيّر ذلك فسنحدّث هذه السياسة ونطلب الموافقة حيث يُشترط."
                      : "The Platform uses browser storage that is necessary to run the service: your sign-in session, your language and theme preferences, a short-lived record of the campaign (UTM) tags on the link you arrived from, kept only for the browser session, a mark that you opened a gym's or trainer's page or an invite today, so your visit is counted once, and the code of an invite you are in the middle of accepting, for a day at most, so that you come back to it after signing in, and a list of the errors we were told about that day, so that each is reported once. We do not use advertising cookies. Cloudflare may set its own cookies as needed for security. If this changes we will update this policy and ask for consent where required."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "9. من يتدربون: تطبيق MTDRB Go وصفحة حسابي" : "9. People Who Train: the MTDRB Go App and Your Account Page"}
                  </h2>
                  <p>
                    {isArabic
                      ? "ينطبق هذا القسم عليك إذا كان لديك حساب شخصي، لا حساب عمل. نحن من يقرر كيف يُستخدم حسابك وسجلك الشخصي (المتحكم في البيانات). أما السجلات التي يحتفظ بها ناديك أو مدربك عنك فهو المسؤول عنها كما يوضح القسم 6."
                      : "This section is for you if you have a personal account rather than a business one. We decide how your account and your own log are used (we are the \"controller\"). The records your gym or coach keeps about you are theirs, as section 6 explains."}
                  </p>
                  <ul className="list-disc space-y-3 ps-5">
                    <li>
                      {isArabic
                        ? "ما نحتفظ به: بريدك الإلكتروني واسمك إن أدخلته، وما تختار إدخاله: الجنس وتاريخ الميلاد والطول والوزن ومستوى النشاط وتفضيلات التدريب وما إذا كنتِ حاملًا أو مرضعًا، والأهداف، والطعام والماء والتمارين وتسجيلات الحضور والوزن وقياسات الجسم، والشارات التي حصلت عليها، والمجتمعات والتحديات التي انضممت إليها ومنشوراتك فيها، والوصفات التي تشاركها والتي تحفظها من الآخرين، وما اشتركت فيه من تتبع شخصي. ويُحفظ لناديك أو مدربك أيضًا تاريخ أي تجميد أو إلغاء لعضويتك وسببه، وهو ضمن نسخة بياناتك. وكذلك الرسائل التي أرسلها إليك عبر MTDRB، وما إذا كنت تقبل تذكيراته، وما سجّله عنك عندما سألت عن الانضمام (اسمك وبيانات تواصلك وكيف سمعت عنه)، ورموز الخصم التي أرسلتها أو استخدمتها."
                        : "What we keep: your email address and your name if you gave it, and what you choose to enter: sex, date of birth, height, weight, activity level, training preferences and whether you are pregnant or nursing; your goals; the food, water, workouts, check-ins, weigh-ins and body measurements you log; the badges you earn; the communities and challenges you join and what you post there; the recipes you share and the ones you use from others; and your personal tracking subscription. For your gym or coach we also keep the dates and reason of any freeze or cancellation of your membership, the messages it sent you through MTDRB and whether you accept its reminders, what it wrote down when you asked about joining (your name, contact details and how you heard about it), and the promo codes you sent or used. Your copy of your data includes them."}
                    </li>
                    <li>
                      {isArabic
                        ? "ما قد يحتفظ به ناديك أو مدربك: ملفك لديه، ومنه إجاباتك عن الاستبيان الصحي، وإقرار إخلاء المسؤولية الذي وقّعته، والبرامج التدريبية التي أعدّها لك وما أنجزته منها، والأهداف والقياسات التي سجّلها، وملاحظاته والإصابات التي ذكرتها. نحفظ ذلك نيابةً عنه ولا يراه إلا طاقمه المخوّل. وتشمل نسخة بياناتك كل ذلك ما عدا الملاحظات وسجل الإصابات، فاطلبها منه مباشرة. وقد يرسل لك المدرب رابطًا لفاتورة أو لملخص تقدمك يحمل اسمك الأول؛ يفتحه كل من لديه الرابط إلى أن تنتهي مدته."
                        : "What your gym or coach may keep: a client file with your health questionnaire answers, the waiver you signed, the training programmes they set for you and what you completed, the targets and measurements they record, their own notes, and injuries you told them about. We store it for them, and only their authorised staff see it. Your copy of your data includes all of it except the notes and the injury log: ask them directly for those. A coach may also send you a link to an invoice or a summary of your progress with your first name on it; anyone who has the link can open it until it expires."}
                    </li>
                    <li>
                      {isArabic
                        ? "بعض ذلك معلومات صحية. نستخدمها لحساب أهدافك اليومية ضمن حدود آمنة ولعرض تقدمك عليك. لا نبيعها ولا نستخدمها للإعلانات. ونحصي أيضًا عدد من يستخدمون كل جزء من MTDRB، مثل عدد من سجّلوا وجبة هذا الشهر، لنعرف ما يفيد، فنرى العدد لا الأشخاص. ويمكنك ترك معظم هذه المعلومات فارغًا، لكننا لا نستطيع حينها حساب الأهداف لك."
                        : "Some of this is information about your health. We use it to work out your daily targets within safe limits and to show you your progress. We do not sell it or use it for advertising. We also count how many people use each part of MTDRB, for example how many logged a meal this month, to see what helps: we see the number, not who they are. You can leave most of this information out, but then we cannot work out targets for you."}
                    </li>
                    <li>
                      {isArabic
                        ? "من يراه: سجلك خاص. لا يراه نادٍ أو مدرب إلا إذا شاركته معه، ويمكنك إيقاف المشاركة متى شئت. وعند المشاركة يرى طاقمه سجلك وأهدافك وعمرك وجنسك وطولك وتفضيلات تدريبك، ولا يرى تاريخ ميلادك ولا ما ذكرته عن الحمل أو الرضاعة. ويرى مشرفو المجتمع أسماء أعضائه، ولا يظهر اسمك في لوحة تحدٍّ إلا إذا اخترت ذلك. وإذا أبلغ أحد عن منشور أو مجتمع، يقرأ فريق MTDRB البلاغ والمنشور ومعه بريد كاتبه، وقد يزيله، ولا نكشف هوية من أبلغ. وإذا شاركت وصفة فيمكن لأي شخص يستخدم MTDRB Go، حتى من دون حساب، أن يرى اسمها ومكوناتها وتحضيرها وأرقامها، مع اسمك الأول والحرف الأول من اسم عائلتك إن اخترت ذلك (أو اسم عمل المدرب إن كان له إعلان في السوق)، أو من دون أي اسم. ولا تُظهر الوصفة متى سجلت وجبة ولا أي شيء آخر من سجلك. ويرى فريق MTDRB لمن هي، حتى إن شاركتها من دون اسم."
                        : "Who sees it: your log is private. A gym or coach sees it only if you share it with them, and you can stop at any time. While you share, their staff see your log, goals, age, sex, height and training preferences, never your date of birth or what you said about pregnancy or nursing. The admins of a community see its members' names, and a challenge leaderboard shows your name only if you choose it. If somebody reports a post or a community, the MTDRB team reads the report and the post, with its author's email address, and may remove it; we never say who reported it. If you share a recipe, anyone using MTDRB Go, even without an account, can see its name, ingredients, instructions and figures, with your first name and initial if you choose that (a coach's business name for a coach with a listing), or with no name at all. It never shows when you logged a meal or anything else from your log. The MTDRB team can see whose it is, also when you share it without a name."}
                    </li>
                    <li>
                      {isArabic
                        ? "تطبيق صحتي من Apple: إذا ربطته في التطبيق نقرأ منه خطواتك وطاقتك النشطة وتمارينك ووزنك: آخر ثلاثة أشهر عند الربط، ثم أحدث الأيام كلما فتحت التطبيق. وبهذا يصل ما تسجّله فيه ساعة Apple أو Fitbit أو ميزان ذكي أو تطبيق آخر. نحفظه مع سجلك لنعرضه بجانب ما تُدخله، ولنحتسب تمرينًا لم تسجّله، ولتبقى أهدافك متوافقة مع وزنك. ولا نكتب شيئًا في تطبيق صحتي. لا نبيع ما يأتي منه أبدًا ولا نستخدمه للإعلانات، ولا يصل شيء منه إلى تطبيق ذكاء اصطناعي تربطه؛ أما ما يراه ذلك التطبيق من أهدافك اليومية وتقدير ما يحرقه جسمك من سعرات فيتبع أحدث وزن لك. ولا يراه نادٍ أو مدرب إلا ما دمت تشارك سجلك معه، ويُحتسب التمرين في التحديات التي تنضم إليها. ويمكنك إيقاف ذلك أو حذف ما جاء من التطبيق أو من حسابي ← الحساب، وهو ضمن نسخة بياناتك."
                        : "Apple Health: if you connect it in the app, we read your steps, active energy, workouts and weight from it: the last three months when you connect, and after that the most recent days whenever you open the app. That is how what an Apple Watch, a Fitbit, a smart scale or another app records there reaches us. We keep it with your log, to show it beside what you enter, to count a workout you did not log and to keep your targets in step with your weight. We write nothing to Apple Health. We never sell what comes from it or use it for advertising, and no AI app you connect gets any of it; the daily targets and the estimate of the calories your body uses, which such an app does see, follow your latest weight. A gym or coach sees it only while you share your log with them, and a workout counts in the challenges you join. You can stop it, or delete what came in, in the app or under My account → Account, and your copy of your data includes it."}
                    </li>
                    <li>
                      {isArabic
                        ? "مساعد ذكاء اصطناعي: إذا ربطت حسابك بنفسك بتطبيق مثل ChatGPT أو Claude، فما يطلبه منك ذلك التطبيق من سجلك وأهدافك يُرسل إلى الشركة التي تصنعه، ويخضع لسياستها، ما عدا ما جاء من تطبيق صحتي فلا يُرسل أبدًا. ولا يُرسل شيء من سجلك الخاص ما لم تربطه. وقد يربط مدربك الشخصي تطبيقًا كهذا ليخطط لجلساتك ويكتب برامجك، فيصله اسمك الأول، وجلساتك معه، ومواعيد باقتك، والهدف الذي سجّله لك وبرنامجك والتمارين التي سجّلها لك. ولا تصله إصاباتك (موضعها وشدتها وما يجب تجنبه) إلا إذا فعّل مدربك ذلك، ولا يصله أبدًا اسم عائلتك أو بيانات تواصلك أو إقرارك أو ملاحظات مدربك أو سجلك الخاص، حتى لو شاركته مع مدربك."
                        : "AI assistants: if you connect an app such as ChatGPT or Claude yourself, whatever it asks for from your log and goals is sent to the company that makes it, under that company's own policy, except what came from Apple Health, which is never sent. Nothing from your own log is sent unless you connect one. A personal trainer you train with may connect such an app to plan your sessions and write your programmes. It then gets your first name, your sessions with them, your package dates, the goal they recorded for you, your programme and the workouts they logged for you. It gets your injuries (where, how serious and what to avoid) only if your trainer turns that on, and never your surname, contact details, waiver, your trainer's notes or your own log, even if you share that log with your trainer."}
                    </li>
                    <li>
                      {isArabic
                        ? "صفحات الأندية والمدربين (mtdrb.net/go): إذا سألت عن الانضمام من صفحة نادٍ أو مدرب، فما تكتبه يصل إليه: اسمك ورقم هاتفك أو بريدك ورسالتك والباقة أو الحصة التي اخترتها والموقع الذي أتيت منه. لا تحتاج إلى حساب لذلك، وهو من يستخدمه ليرد عليك ويحتفظ به في قائمته كما يوضح القسم 6. وإذا راسلته على واتساب فمحادثتك معه على واتساب لا معنا. نعدّ زيارات كل صفحة ومن أي موقع جاءت، من دون أن نسجل من زارها. ولمنع الرسائل المزعجة نحتفظ بصيغة مرمّزة من عنوانك على الإنترنت نحو يومين."
                        : "Gyms' and trainers' pages (mtdrb.net/go): if you ask about joining on a gym's or trainer's page, what you write goes to them: your name, your phone number or email address, your message, the plan or class you chose and which site you came from. You do not need an account for that. They use it to answer you and keep it on their list, as section 6 explains. If you write to them on WhatsApp, that conversation is on WhatsApp, not with us. We count how often each page is opened and which site visitors came from, without recording who they were. To stop spam we keep a scrambled form of your internet address for about two days."}
                    </li>
                    <li>
                      {isArabic
                        ? "الدعوات (mtdrb.net/j): إذا قبلت دعوة من نادٍ أو مدرب نربط حسابك بالعضوية المسجّلة لديه ببريدك نفسه. فإن لم نجدها وطلبت الربط، يصل إليه بريدك والاسم والرقم اللذان تكتبهما كي يجدك في قائمته. وإذا دعوت صديقًا فلا نخبره باسمك، وترى أنت أعدادًا فقط لا أسماء من انضموا. نحتفظ بأن حسابًا انضم من رابطك وبالأيام المجانية التي حصل عليها كلاكما، وهي ضمن نسخة بياناتك. ونعدّ مرات فتح الدعوات من دون أن نسجل من فتحها."
                        : "Invites (mtdrb.net/j): when you accept a gym's or trainer's invite, we connect your account to the membership they hold under the same email address. If there is none and you ask to be connected, they get your email address and the name and number you type, to find you on their list. If you invite a friend, we do not tell them your name, and you see numbers, never who joined. We keep that an account joined from your link and the free days each of you got, and your copy of your data includes them. We count how often invites are opened, without recording who opened them."}
                    </li>
                    <li>
                      {isArabic
                        ? "جهات أخرى: عند مسح الباركود في التطبيق يُرسل رقمه وحده إلى Open Food Facts للبحث عن المنتج، وما يعود منها، أي اسم المنتج وأرقامه، متاح هنا بموجب رخصة قاعدة البيانات المفتوحة (ODbL). ويُشترى اشتراك التتبع الشخصي من Apple وتؤكده لنا RevenueCat، ولا نطّلع على بيانات بطاقتك."
                        : "Others: when you scan a barcode in the app, only its number is sent to Open Food Facts to look the product up. What it sends back, the product's name and figures, is made available here under the Open Database License (ODbL). A personal tracking subscription is bought from Apple and confirmed to us by RevenueCat; we never see your card."}
                      {/* The licence asks for a link to the database and one to its own text. */}
                      <span className="flex flex-wrap gap-x-5">
                        {[
                          ["https://world.openfoodfacts.org/", "Open Food Facts"],
                          ["https://opendatacommons.org/licenses/odbl/1-0/", isArabic ? "رخصة قاعدة البيانات المفتوحة (ODbL)" : "Open Database License (ODbL)"],
                        ].map(([href, name]) => (
                          <a key={href} href={href} target="_blank" rel="noopener noreferrer" className="inline-block py-1 font-semibold text-blue-600 underline dark:text-blue-400">
                            {name}
                          </a>
                        ))}
                      </span>
                    </li>
                    <li>
                      {isArabic
                        ? "عند حدوث عطل: ما يصلنا من التطبيق وهذا الموقع حينها موضّح تحت «تقارير الأعطال» في القسم 1. لا يذكر من أنت ولا ما في سجلك."
                        : "When something fails: what the app and this website tell us then is under \"Error reports\" in section 1. It names neither you nor what is in your log."}
                    </li>
                    <li>
                      {isArabic
                        ? "تذكيرات ناديك أو مدربك: يمكنه أن يطلب من MTDRB إرسال تذكيرات إليك، كقرب انتهاء عضويتك أو فاتورة مستحقة أو عدم حضورك منذ مدة أو عيد ميلادك المسجّل لديه. نرسلها نيابةً عنه بالبريد الإلكتروني عبر Resend الذي يعالج عنوانك ونص الرسالة لهذا الغرض، أو داخل التطبيق، أو يرسلها طاقمه إليك. لا نستخدم في ذلك سجلك الخاص. ويمكنك إيقافها من الرابط في أسفل الرسالة أو من حسابي ← الاشتراكات، ولا يستطيع طاقمه إعادة تشغيلها. وتُحذف الرسائل بعد 400 يوم."
                        : "Reminders from your gym or coach: they can have MTDRB remind you, for example that your membership is ending, that an invoice is unpaid, that you have not been for a while, or wish you a happy birthday on the date they have for you. We send these for them by email, through Resend, which handles your address and the message for that purpose, or inside the app; or their staff send them to you. Your own private log is not used for this. You can stop them with the link at the foot of the email or under My account → Memberships, and their staff cannot turn them back on. The messages are deleted after 400 days."}
                    </li>
                    <li>
                      {isArabic
                        ? "الإشعارات على هاتفك: إذا سمحت بها في التطبيق نحتفظ برمز الإشعارات الخاص بهاتفك (العنوان الذي تمنحه له Expo وApple لهذا الغرض)، ولغته ومنطقته الزمنية، وإصدار التطبيق، والأنواع التي أوقفتها، وتوصل إليك Expo وApple الإشعارات نيابةً عنا. ونحذف الرمز عندما تسجّل الخروج على ذلك الهاتف أو تحذف حسابك أو يتعذّر الوصول إلى الهاتف، وإلا فبعد تسعة أشهر من آخر مرة فتحت فيها التطبيق عليه والإشعارات مفعّلة. فيما عدا رسالة يكتبها ناديك أو مدربك، يذكر الإشعار اسم حصة أو نشاط تجاري أو مجتمع، ولا يذكر أبدًا مبلغًا أو وزنًا أو ما في سجلك. ويصل إلى ناديك أو مدربك إشعار باسمك الأول عندما تحجز أو تُلغي أو ترسل طلبًا أو تُكمل يومًا من برنامجه أو تملأ نموذجه. ويمكن للتطبيق أن يذكّرك من نفسه أيضًا، مثلًا بتسجيل يومك، وتبقى هذه التذكيرات على هاتفك ولا نطّلع عليها. تُحذف قائمة الإشعارات بعد 60 يومًا. ويمكنك إيقاف ما شئت من الحساب ← الإشعارات في التطبيق، أو من إعدادات iPhone."
                        : "Notifications on your phone: if you allow them in the app, we keep your phone's notification token (the address Expo and Apple give it for this), its language and time zone, the app's version and which kinds you switched off, and Expo and Apple deliver the notifications for us. We delete the token when you sign out on that phone, when you delete your account or when the phone can no longer be reached, and otherwise nine months after you last opened the app there with notifications on. Except for a message your gym or coach writes, a notification names a class, a business or a community, never an amount, a weight or anything in your log. Your gym or coach is notified, by your first name, when you book, cancel, send a request, finish a day of their programme or fill in their form. The app can also remind you by itself, for example to log your day; those reminders stay on your phone and we never see them. The list of notifications is deleted after 60 days. Switch off what you like under Account → Notifications in the app, or in your iPhone's settings."}
                    </li>
                    <li>
                      {isArabic
                        ? "تنزيل بياناتك وحذفها: من حسابي ← الحساب على هذا الموقع يمكنك تنزيل نسخة من ذلك كله وحذف حسابك. يحذف الحذفُ دخولك وملفك وأهدافك وكل ما سجلته بنفسك، وأي مجتمع أنشأته، والوصفات التي شاركتها. وتبقى منشوراتك في مجتمعات الآخرين من دون اسمك، وتبقى لدى الآخرين نسخ الوصفات التي حفظوها، ويحتفظ ناديك أو مدربك بسجلاته عنك (العضوية والفواتير والجلسات وملفك لديه). ألغِ اشتراك التتبع من إعدادات حساب Apple أولًا، فالحذف لا يلغيه."
                        : "Downloading and deleting: under My account → Account on this website you can download a copy of all of this and delete your account. Deleting removes your sign-in, your profile, your goals, everything you logged yourself, any community you created and the recipes you shared. Posts you wrote in other people's communities stay, without your name, copies of your recipes that others saved stay with them, and your gym or coach keeps its own records about you (membership, invoices, sessions and the client file). Cancel a tracking subscription in your Apple Account settings first, because deleting does not."}
                    </li>
                  </ul>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "10. التواصل" : "10. Contact"}
                  </h2>
                  <p>
                    {isArabic
                      ? "لأي أسئلة تخص الخصوصية أو لممارسة حقوقك بما لا تتيحه هذه الأدوات، راسلنا على legal@mtdrb.net."
                      : "For privacy questions, or to exercise a right these tools do not cover, write to legal@mtdrb.net."}
                  </p>
                </div>
              </article>
            )}

            {activeTab === "refund" && (
              <article className="prose dark:prose-invert max-w-none space-y-6">
                <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white">
                  {isArabic ? "سياسة الاسترجاع وإلغاء الاشتراكات" : "Refund & Cancellation Policy"}
                </h1>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {isArabic ? "آخر تحديث: 23 ديسمبر 2026" : "Last updated: December 23, 2026"}
                </p>

                <div className="space-y-4 text-gray-600 dark:text-gray-300 leading-relaxed text-sm">
                  <p>
                    {isArabic
                      ? "تهدف سياسة الاسترجاع والإلغاء لدينا إلى توفير الوضوح الكامل لمالكي الصالات الرياضية المشتركين في منصتنا."
                      : "Our Refund and Cancellation Policy outlines the billing rules, proration adjustments, and cancellation terms for our business subscriptions."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "1. فوترة الاشتراك" : "1. Subscription Billing"}
                  </h2>
                  <p>
                    {isArabic
                      ? "يبدأ الوصول فور الاشتراك. إذا كانت هذه أول مرة تشترك فيها فأول 7 أيام مجانية، وتحصّل Apple كامل قيمة الباقة التي اخترتها، شهرية أو سنوية، عند انتهائها ما لم تُلغِ قبل ذلك بـ24 ساعة على الأقل. وإن سبق أن استخدمت الأيام المجانية فتُحصَّل القيمة عند الاشتراك."
                      : "Access starts as soon as you subscribe. If it is your first time, the first 7 days are free and Apple takes the full price of the plan you chose, monthly or yearly, when they end, unless you cancel at least 24 hours before. If you have already used the free days, the price is charged when you subscribe."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "2. تغيير الباقة" : "2. Changing Your Plan"}
                  </h2>
                  <p>
                    {isArabic
                      ? "كل باقة شهرية أو سنوية وتشمل كل شيء: باقة النادي تشمل كل الفروع والتحليلات، فلا توجد ترقية. وعندما تنتقل بين الشهري والسنوي، تحدد Apple موعد سريان التغيير وتعرضه عليك قبل التأكيد."
                      : "Each plan is monthly or yearly and includes everything: a gym's plan covers every location and analytics, so there is nothing to upgrade. When you move between monthly and yearly, Apple decides when the change takes effect and shows it to you before you confirm."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "3. إلغاء الاشتراك وتوافر الخدمة" : "3. Subscription Cancellation"}
                  </h2>
                  <p>
                    {isArabic
                      ? "يمكنك إلغاء تجديد الاشتراك في أي وقت من إعدادات حساب Apple (أو من MTDRB Go ← الحساب). بعد الإلغاء يظل حسابك نشطًا بكامل الصلاحيات حتى نهاية الفترة المدفوعة أو الأيام المجانية."
                      : "You may cancel your subscription renewal at any time in your Apple Account settings (or from MTDRB Go → Account). After cancelling, your workspace stays active with all its features until the end of the period you have paid for, or of your free days."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "4. استرداد الأموال" : "4. Refunds"}
                  </h2>
                  <p>
                    {isArabic
                      ? "تُرد مشتريات App Store من قِبل Apple وفق قواعدها؛ ولا يمكننا رد مبالغ مشتريات App Store بأنفسنا. يؤدي الاسترداد إلى إنهاء الاشتراك، ومنه اشتراك المتتبع الشخصي، فنزّل بياناتك قبل ذلك من الإعدادات ← البيانات والخصوصية (أو من حسابي ← الحساب إذا كان حسابك شخصيًا)؛ مع عدم المساس بأي حقوق يمنحك إياها القانون."
                      : "Purchases made in MTDRB Go are refunded by Apple under Apple's rules; we can't issue App Store refunds ourselves. A refund ends the subscription, including the personal tracker subscription, so download your data first from Settings → Data & privacy (or My account → Account for a personal account). This does not affect any rights the law gives you."}
                  </p>
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white pt-2">
                    {isArabic ? "كيف تطلب الاسترداد" : "How to request a refund"}
                  </h3>
                  <p>
                    {isArabic
                      ? "اطلب الاسترداد من Apple عبر reportaproblem.apple.com بحساب Apple الذي اشتريت به. ولأي سؤال راسلنا على legal@mtdrb.net."
                      : "Ask Apple at reportaproblem.apple.com, signed in to the Apple Account you bought with. For any question, email legal@mtdrb.net."}
                  </p>

                  <h2 className="text-lg font-bold text-gray-900 dark:text-white pt-2 border-b border-gray-100 dark:border-gray-700 pb-2">
                    {isArabic ? "5. حذف الحساب" : "5. Deleting Your Account"}
                  </h2>
                  <p>
                    {isArabic
                      ? "حذف ناديك نهائياً من الإعدادات ← البيانات والخصوصية لا يُلغي اشتراك App Store: ألغِه من إعدادات حساب Apple حتى لا يتجدد."
                      : "Permanently deleting your gym from Settings → Data & privacy does not cancel an App Store subscription: cancel it in your Apple Account settings so it doesn't renew."}
                  </p>
                </div>
              </article>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};

export default Legal;
