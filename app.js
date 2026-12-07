const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
const $ = (id) => document.getElementById(id);

// ---------- أدوات ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const arDay = (ds) => new Date(ds + "T00:00:00").toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const arTime = (t) => { const [h, m] = t.split(":").map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return d.toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" }); };
const waNum = (p) => { p = String(p || "").replace(/\D/g, ""); return p.startsWith("0") ? "20" + p.slice(1) : p; };

function toast(text, isErr = false) {
  const m = $("msg");
  m.textContent = text;
  m.className = isErr ? "err" : "";
  m.style.display = "block";
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (m.style.display = "none"), 3800);
}
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}
async function run(btn, fn) {
  if (btn) btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message || "حصل خطأ", true); }
  finally { if (btn) btn.disabled = false; }
}

// ---------- الحالة ----------
let code = localStorage.getItem("clinic_code") || "";
let role = null;
let me = null;                       // بيانات المريض
let selDate = null, selTime = null;
let taken = [];
let viewMonth = new Date(); viewMonth.setDate(1); viewMonth.setHours(0, 0, 0, 0);
let doctorTimer = null;

function show(view) {
  ["loginView", "patientView", "doctorView"].forEach((v) => $(v).classList.toggle("hide", v !== view));
  clearInterval(doctorTimer);
}

// ---------- الدخول ----------
async function login(c, silent) {
  try {
    const r = await rpc("app_login", { p_code: c });
    if (!r.role) throw new Error("الكود غلط");
    code = c; role = r.role;
    localStorage.setItem("clinic_code", c);
    if (role === "doctor") await openDoctor(); else await openPatient();
  } catch (e) {
    show("loginView");
    if (!silent) toast(e.message, true);
  }
}

$("loginForm").onsubmit = (e) => {
  e.preventDefault();
  run($("loginBtn"), () => login($("codeInput").value.trim(), false));
};
document.addEventListener("click", (e) => {
  if (e.target.matches("[data-logout]")) {
    localStorage.removeItem("clinic_code");
    code = ""; role = null; me = null; selDate = selTime = null;
    $("codeInput").value = "";
    show("loginView");
  }
});

// ============ المريض ============
async function openPatient() {
  show("patientView");
  $("docPhone").textContent = CONFIG.PHONE;
  $("docPhone").href = "tel:" + CONFIG.PHONE;
  $("callBtn").href = "tel:" + CONFIG.PHONE;
  await loadPatient();
  renderCal();
  if (selDate) await pickDate(selDate);
}

async function loadPatient() {
  me = await rpc("patient_me", { p_code: code });
  $("hello").textContent = "أهلاً " + me.name;
  const a = me.appointment;
  const msg = a
    ? `السلام عليكم دكتور ماير، أنا ${me.name}، ميعاد جلستي ${arDay(a.date)} الساعة ${arTime(a.time)}.`
    : `السلام عليكم دكتور ماير، أنا ${me.name}.`;
  $("waBtn").href = `https://wa.me/${waNum(CONFIG.PHONE)}?text=${encodeURIComponent(msg)}`;

  $("currentBox").className = "card" + (a ? " current" : "");
  $("currentBox").innerHTML = a
    ? `<h2>ميعاد جلستك الجاية</h2>
       <div><b>${arDay(a.date)}</b></div>
       <div>الساعة <b>${arTime(a.time)}</b></div>
       <div class="actions">
         <button class="ghost small" id="editBtn">تعديل الميعاد</button>
         <button class="danger small" id="cancelBtn">إلغاء الجلسة</button>
       </div>`
    : `<h2>ميعاد جلستك الجاية</h2><div class="empty">لسه مفيش ميعاد محجوز. اختار اليوم والساعة من تحت.</div>`;
  $("bookTitle").textContent = a ? "تعديل ميعاد الجلسة" : "احجز جلستك الجاية";
  $("submitBtn").textContent = a ? "Submit — تأكيد التعديل" : "Submit — تأكيد الحجز";
}

$("currentBox").onclick = (e) => {
  if (e.target.id === "editBtn") {
    $("bookCard").scrollIntoView({ behavior: "smooth" });
    toast("اختار اليوم والساعة الجداد وبعدين اضغط Submit");
  }
  if (e.target.id === "cancelBtn" && confirm("متأكد إنك عايز تلغي الجلسة؟")) {
    run(e.target, async () => {
      await rpc("patient_cancel", { p_code: code });
      toast("تم إلغاء الجلسة");
      selDate = selTime = null;
      await loadPatient(); renderCal(); $("slotsBox").classList.add("hide"); updateSubmit();
    });
  }
};

// ----- التقويم -----
function isOffDay(d) { return CONFIG.OFF_DAYS.includes(d.getDay()); }
function renderCal() {
  const y = viewMonth.getFullYear(), m = viewMonth.getMonth();
  $("calTitle").textContent = viewMonth.toLocaleDateString("ar-EG", { month: "long", year: "numeric" });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const max = new Date(today); max.setDate(max.getDate() + CONFIG.MAX_DAYS_AHEAD);
  const offset = (new Date(y, m, 1).getDay() + 1) % 7;      // الأسبوع بيبدأ السبت
  const days = new Date(y, m + 1, 0).getDate();
  let html = ["س", "ح", "ن", "ث", "ر", "خ", "ج"].map((n) => `<div class="dow">${n}</div>`).join("");
  html += "<div></div>".repeat(offset);
  for (let d = 1; d <= days; d++) {
    const dt = new Date(y, m, d), ds = ymd(dt);
    const dis = dt < today || dt > max || isOffDay(dt);
    html += `<button class="d${ds === ymd(today) ? " today" : ""}${ds === selDate ? " sel" : ""}" data-date="${ds}" ${dis ? "disabled" : ""}>${d.toLocaleString("ar-EG")}</button>`;
  }
  $("cal").innerHTML = html;
  const thisMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  $("prevM").disabled = viewMonth <= thisMonth;
  $("nextM").disabled = new Date(y, m + 1, 1) > max;
}
$("prevM").onclick = () => { viewMonth.setMonth(viewMonth.getMonth() - 1); renderCal(); };
$("nextM").onclick = () => { viewMonth.setMonth(viewMonth.getMonth() + 1); renderCal(); };
$("cal").onclick = (e) => {
  const ds = e.target.dataset.date;
  if (ds) run(null, () => pickDate(ds));
};

// ----- الساعات -----
async function pickDate(ds) {
  selDate = ds; selTime = null;
  renderCal();
  $("slotsBox").classList.remove("hide");
  $("slotsTitle").textContent = arDay(ds);
  $("slots").innerHTML = `<div class="meta">جاري التحميل...</div>`;
  updateSubmit();
  taken = await rpc("patient_taken", { p_code: code, p_date: ds });
  renderSlots();
}
function renderSlots() {
  const now = new Date();
  const isToday = selDate === ymd(now);
  const step = CONFIG.SLOT_MINUTES;
  let html = "";
  for (let t = CONFIG.WORK_START * 60; t + step <= CONFIG.WORK_END * 60; t += step) {
    const time = `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
    const rec = taken.find((x) => x.time === time);
    const past = isToday && time <= hhmm(now);
    const other = rec && !rec.mine;
    const mine = rec && rec.mine;
    html += `<button data-time="${time}" class="${time === selTime ? "sel" : ""}${mine ? " mine" : ""}" ${past || other ? "disabled" : ""}>${arTime(time)}${mine ? " ✓" : ""}</button>`;
  }
  $("slots").innerHTML = html || `<div class="empty">مفيش ساعات متاحة</div>`;
}
$("slots").onclick = (e) => {
  const t = e.target.dataset.time;
  if (!t) return;
  selTime = t; renderSlots(); updateSubmit();
};
function updateSubmit() { $("submitBtn").disabled = !(selDate && selTime); }

$("submitBtn").onclick = () => run($("submitBtn"), async () => {
  const wasEdit = !!me.appointment;
  await rpc("patient_book", { p_code: code, p_date: selDate, p_time: selTime });
  toast(wasEdit ? "تم تعديل الميعاد ✔ وظهر عند الدكتور" : "تم الحجز ✔ وظهر عند الدكتور");
  selDate = selTime = null;
  $("slotsBox").classList.add("hide");
  await loadPatient(); renderCal(); updateSubmit();
  window.scrollTo({ top: 0, behavior: "smooth" });
});

// ----- الدفع -----
$("instaBtn").onclick = () => {
  $("payNum").textContent = CONFIG.INSTAPAY_ADDRESS;
  const link = $("payLink");
  if (CONFIG.INSTAPAY_LINK) { link.href = CONFIG.INSTAPAY_LINK; link.classList.remove("hide"); } else link.classList.add("hide");
  $("payModal").classList.remove("hide");
};
$("closePay").onclick = () => $("payModal").classList.add("hide");
$("payModal").onclick = (e) => { if (e.target.id === "payModal") $("payModal").classList.add("hide"); };
$("copyPay").onclick = async () => {
  try { await navigator.clipboard.writeText(CONFIG.INSTAPAY_ADDRESS); toast("تم نسخ الرقم"); }
  catch { toast("انسخ الرقم يدوياً", true); }
};

// ============ الدكتور ============
let appts = [], pats = [];

async function openDoctor() {
  show("doctorView");
  await loadDoctor();
  doctorTimer = setInterval(() => loadDoctor().catch(() => {}), 60000);
}
async function loadDoctor() {
  [appts, pats] = await Promise.all([
    rpc("doctor_appointments", { p_code: code }),
    rpc("doctor_patients", { p_code: code }),
  ]);
  renderAppts(); renderPats();
}

function setTab(t) {
  $("tabAppts").classList.toggle("on", t === "appts");
  $("tabPats").classList.toggle("on", t === "pats");
  $("apptsPane").classList.toggle("hide", t !== "appts");
  $("patsPane").classList.toggle("hide", t !== "pats");
}
$("tabAppts").onclick = () => setTab("appts");
$("tabPats").onclick = () => setTab("pats");
$("showPast").onchange = renderAppts;

function renderAppts() {
  const now = new Date();
  const nowKey = `${ymd(now)} ${hhmm(now)}`;
  const upcoming = appts.filter((a) => `${a.date} ${a.time}` >= nowKey);
  $("apptCount").textContent = upcoming.length;
  const list = $("showPast").checked ? appts : upcoming;
  if (!list.length) { $("apptList").innerHTML = `<div class="empty">مفيش مواعيد مسجلة</div>`; return; }
  let html = "", last = "";
  list.forEach((a) => {
    if (a.date !== last) { html += `<div class="day">${arDay(a.date)}</div>`; last = a.date; }
    const past = `${a.date} ${a.time}` < nowKey;
    html += `<div class="item" ${past ? 'style="opacity:.55"' : ""}>
      <div><b>${arTime(a.time)}</b> — ${esc(a.name)}
        <div class="meta"><span dir="ltr">${esc(a.phone || "")}</span></div></div>
      <div class="actions" style="margin:0">
        ${a.phone ? `<a href="https://wa.me/${waNum(a.phone)}" target="_blank" rel="noopener"><button class="ghost small">واتساب</button></a>` : ""}
        ${past ? "" : `<button class="danger small" data-cancel="${a.id}">إلغاء</button>`}
      </div></div>`;
  });
  $("apptList").innerHTML = html;
}
$("apptList").onclick = (e) => {
  const id = e.target.dataset.cancel;
  if (id && confirm("إلغاء ميعاد المريض ده؟")) run(e.target, async () => {
    await rpc("doctor_cancel_appt", { p_code: code, p_id: Number(id) });
    toast("تم إلغاء الميعاد");
    await loadDoctor();
  });
};

function renderPats() {
  $("patCount").textContent = pats.length;
  $("patList").innerHTML = pats.length ? pats.map((p) => `
    <div class="item">
      <div><b>${esc(p.name)}</b> <span class="meta" dir="ltr">${esc(p.phone || "")}</span>
        <div>الكود: <span class="code">${esc(p.code)}</span></div></div>
      <div class="actions" style="margin:0">
        <button class="ghost small" data-copy="${esc(p.code)}">نسخ الكود</button>
        ${p.phone ? `<button class="ghost small" data-send="${p.id}">إرسال واتساب</button>` : ""}
        <button class="danger small" data-del="${p.id}">حذف</button>
      </div></div>`).join("") : `<div class="empty">لسه مسجلتش مرضى</div>`;
}
$("patForm").onsubmit = (e) => {
  e.preventDefault();
  run($("patBtn"), async () => {
    const r = await rpc("doctor_add_patient", {
      p_code: code, p_name: $("pName").value, p_phone: $("pPhone").value, p_patient_code: $("pCode").value || null,
    });
    $("patForm").reset();
    toast(`تم تسجيل ${r.name} — الكود: ${r.code}`);
    await loadDoctor();
  });
};
$("patList").onclick = (e) => {
  const d = e.target.dataset;
  if (d.copy) navigator.clipboard.writeText(d.copy).then(() => toast("تم نسخ الكود"), () => toast("انسخ الكود يدوياً", true));
  if (d.send) {
    const p = pats.find((x) => String(x.id) === d.send);
    const url = location.href.split("?")[0].split("#")[0];
    const text = `أهلاً ${p.name}، كود دخولك لحجز جلساتك مع د. ماير أشرف: ${p.code}\nالرابط: ${url}`;
    window.open(`https://wa.me/${waNum(p.phone)}?text=${encodeURIComponent(text)}`, "_blank");
  }
  if (d.del && confirm("حذف المريض هيمسح مواعيده كمان. متأكد؟")) run(e.target, async () => {
    await rpc("doctor_delete_patient", { p_code: code, p_id: Number(d.del) });
    toast("تم الحذف");
    await loadDoctor();
  });
};

// ---------- التشغيل ----------
if (code) login(code, true); else show("loginView");
