// حط بيانات مشروعك من Supabase > Project Settings > API
const CONFIG = {
  SUPABASE_URL: "https://YOUR-PROJECT.supabase.co",
  SUPABASE_ANON_KEY: "YOUR-ANON-PUBLIC-KEY",

  DOCTOR_NAME: "DR : Mayer Ashraf",
  PHONE: "01201924162",          // رقم الموبايل (بيستخدم للمكالمة والواتساب والدفع)

  // الدفع بإنستا باي: اكتب عنوان الدفع (IPA) بتاعك لو مختلف عن الرقم،
  // وممكن تحط لينك دفع جاهز في INSTAPAY_LINK لو عندك (سيبه "" لو مفيش)
  INSTAPAY_ADDRESS: "01201924162",
  INSTAPAY_LINK: "",

  // مواعيد العمل
  WORK_START: 10,                // أول ساعة (١٠ الصبح)
  WORK_END: 20,                  // آخر ساعة تنتهي عندها الجلسات (٨ مساءً)
  SLOT_MINUTES: 60,              // مدة الجلسة بالدقايق
  OFF_DAYS: [5],                 // أيام الإجازة: 5 = الجمعة (0 = الأحد ... 6 = السبت)
  MAX_DAYS_AHEAD: 60             // أقصى مدة للحجز مقدماً (بالأيام)
};
