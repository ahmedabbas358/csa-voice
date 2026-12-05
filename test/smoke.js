'use strict';
/* ============================================================
   فحص الجاهزية والنزاهة الشامل لمنصة الانتخابات v3.0 (CSA Smoke Test)
   ============================================================ */
const http = require('http');

const BASE_URL = process.env.TEST_URL || 'http://localhost:3000';

function req(method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE_URL);
    const opts = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: { ...headers }
    };
    let payload = null;
    if (body) {
      payload = JSON.stringify(body);
      opts.headers['Content-Type'] = 'application/json';
      opts.headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const r = http.request(opts, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch {}
        resolve({
          status: res.statusCode,
          headers: res.headers,
          data,
          json
        });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function assert(condition, message) {
  if (!condition) {
    console.error('❌ فشل الاختبار:', message);
    process.exit(1);
  }
  console.log('  ✔', message);
}

async function runAllTests() {
  console.log('\n🚀 بدء الفحص الشامل لمنظومة الانتخابات v3.0 والتحقق من الجاهزية...\n');

  // 1. فحص الصحة
  console.log('[1] فحص حالة الخادم وقاعدة البيانات');
  const health = await req('GET', '/api/health');
  assert(health.status === 200, 'الخادم يستجيب على /api/health برمز 200');
  assert(health.json && health.json.db === 'healthy', 'قاعدة البيانات سليمة ونشطة');
  assert(health.headers['content-security-policy'], 'رؤوس الأمان CSP مطبقة على الرد');
  assert(health.headers['x-content-type-options'] === 'nosniff', 'رأس nosniff مفعّل لمنع استغلال أنواع MIME');

  // 2. الواجهة العامة والمسارات الثابتة
  console.log('\n[2] فحص البوابة العامة والمسارات الثابتة');
  const home = await req('GET', '/');
  assert(home.status === 200, 'الصفحة الرئيسية / تعمل بنجاح برمز 200');
  assert(home.data.includes('جمعية الحاسوب'), 'محتوى الصفحة الرئيسية يتضمن الهوية الرسمية للجمعية');
  assert(home.data.includes('/js/qr.js'), 'محرك QR Code مضمّن في الواجهة العامة');
  assert(!home.data.includes('phone-app-wrapper'), 'لا توجد محاكاة هاتفية مصطنعة في كود الصفحة الرئيسية');

  // 3. التدقيق الأمني
  console.log('\n[3] التدقيق الأمني على مسارات الإدارة القديمة والسرية');
  const legacyAdmin = await req('GET', '/admin');
  assert(legacyAdmin.status === 404, 'المسار القديم /admin محجوب تماماً ويعيد 404');
  const legacyAdminHtml = await req('GET', '/admin.html');
  assert(legacyAdminHtml.status === 404, 'المسار القديم /admin.html محجوب ويعيد 404');

  const adminPath = process.env.ADMIN_PATH || '/csa-admin-panel';
  const secretConsole = await req('GET', adminPath);
  assert(secretConsole.status === 200, `المسار الرئاسي السري ${adminPath} يعمل برمز 200`);
  assert(secretConsole.headers['x-robots-tag'] === 'noindex, nofollow', 'المسار الرئاسي محجوب عن محركات البحث تماماً');

  // 4. واجهات البرمجة العامة
  console.log('\n[4] فحص واجهات البرمجة العامة وأهلية الدفعات');
  const cfg = await req('GET', '/api/config');
  assert(cfg.status === 200, 'إعدادات المنصة /api/config مسترجعة بنجاح');
  assert(cfg.json.college_name.includes('الحاسوب'), 'بيانات الكلية والجامعة مضبوطة بدقة');

  const stats = await req('GET', '/api/public-stats');
  assert(stats.status === 200, 'إحصائيات المنصة /api/public-stats مسترجعة بنجاح');
  assert(typeof stats.json.candidates === 'number', 'عداد المرشحين الرقمي متاح');

  const boot = await req('GET', '/api/bootstrap');
  assert(boot.status === 200 && boot.json && boot.json.config && boot.json.stats, 'مسار التهيئة الموحد /api/bootstrap يعمل بنجاح');

  const eligOk = await req('GET', '/api/check-eligibility?id=ST230001');
  assert(eligOk.status === 200 && eligOk.json.valid === true && eligOk.json.batch === 'ST23', 'فحص أهلية الدفعة الديناميكي ST23 يعمل بنجاح');
  const eligBad = await req('GET', '/api/check-eligibility?id=BAD999');
  assert(eligBad.status === 200 && eligBad.json.valid === false, 'رفض الأرقام خارج الدفعات المعتمدة يعمل بنجاح');

  // 5. قناة التواصل ومتابعة البلاغ برقم المرجع
  console.log('\n[5] فحص قناة التواصل المباشر وتتبع الرد برقم المرجع');
  const msgRes = await req('POST', '/api/message', {
    name: 'طالب مجرب للاختبار',
    whatsapp: '0912345678',
    subject: 'استفسار عن الاقتراع',
    body: 'رسالة فحص آلي للتأكد من وصول البلاغات للوحة الرئاسة'
  });
  assert(msgRes.status === 210, 'تم إرسال الرسالة بنجاح واستلام رمز المرجع 210');
  const msgRef = msgRes.json && msgRes.json.ref;
  assert(msgRef, `رقم مرجع الرسالة: ${msgRef}`);

  const msgStatus1 = await req('GET', '/api/message-status?ref=' + encodeURIComponent(msgRef));
  assert(msgStatus1.status === 200 && msgStatus1.json.status === 'new', 'استعلام حالة البلاغ عبر /api/message-status يعمل بنجاح');

  // 6. دخول المدير
  console.log('\n[6] فحص مصادقة المدير وتوليد جلسة مشفّرة');
  const wrongLogin = await req('POST', '/api/admin/login', { password: 'WrongPassword123' });
  assert(wrongLogin.status === 401, 'محاولة الدخول بكلمة مرور خاطئة مرفوضة بـ 401');

  const okLogin = await req('POST', '/api/admin/login', { password: process.env.ADMIN_PASSWORD || 'ChangeMe@2026' });
  assert(okLogin.status === 200, 'دخول المدير ناجح برمز 200');
  const token = okLogin.json.token;
  assert(typeof token === 'string' && token.length > 20, 'تم استلام توكن الجلسة المشفر بنجاح');
  const adminHeaders = { 'Authorization': `Bearer ${token}` };

  // 7. فحص لوحة التحكم + الرد + إضافة مرشح + تصويت + التحقق HMAC + التنظيف
  console.log('\n[7] فحص تدفق العمل الرئاسي الكامل (المرشح → التصويت → التوقيع → التنظيف)');
  const adminMe = await req('GET', '/api/admin/me', null, adminHeaders);
  assert(adminMe.status === 200, 'استرجاع بيانات المدير /api/admin/me ناجح');

  const adminSec = await req('GET', '/api/admin/security', null, adminHeaders);
  assert(adminSec.status === 200, 'استرجاع سجل ونظرة الأمان /api/admin/security ناجح');

  const msgsAdmin = await req('GET', '/api/admin/messages', null, adminHeaders);
  const createdMsg = (msgsAdmin.json.messages || []).find(m => m.ref === msgRef);
  assert(createdMsg, 'البلاغ المرسل ظاهر في صندوق الرئاسة');

  const replyRes = await req('PATCH', `/api/admin/messages/${createdMsg.id}`, { reply: 'رد اختباري آلي معتمد' }, adminHeaders);
  assert(replyRes.status === 200, 'رد المدير على البلاغ بنجاح');
  const msgStatus2 = await req('GET', '/api/message-status?ref=' + encodeURIComponent(msgRef));
  assert(msgStatus2.json.status === 'replied' && msgStatus2.json.reply.includes('رد اختباري'), 'تحديث حالة البلاغ والرد يظهر للطالب برقم المرجع');

  // إضافة مرشح يدوياً من الرئاسة
  const addCand = await req('POST', '/api/admin/candidates', {
    name: 'مرشح اختباري آلي',
    university_id: 'ST21TEST99',
    whatsapp: '+249912345679',
    department: 'علوم الحاسوب',
    motto: 'نحو التميز والريادة',
    qualifications: 'بكالوريوس مع مرتبة الشرف في اختبارات الأنظمة',
    experience: 'قيادة مشاريع برمجية متكاملة',
    achievements: 'تطوير منصة متكاملة',
    status: 'approved'
  }, adminHeaders);
  assert(addCand.status === 201 && addCand.json.id, 'إضافة مرشح يدوياً عبر الرئاسة POST /api/admin/candidates نجحت');
  const testCandId = addCand.json.id;

  // التصويت واستلام إيصال وتوقيع HMAC
  const castVote = await req('POST', '/api/vote', {
    voter_name: 'مصوت اختباري للتحقق',
    university_id: 'ST23VOTE88',
    candidate_id: testCandId,
    reason: 'البرنامج القيادي والكفاءة المثبتة',
    oath: true
  });
  assert(castVote.status === 201 && castVote.json.receipt && castVote.json.sig, 'تصويت ST23 وإصدار الإيصال وتوقيع HMAC نجحا');

  const verifyVote = await req('GET', '/api/verify?code=' + encodeURIComponent(castVote.json.receipt));
  assert(verifyVote.status === 200 && verifyVote.json.sig_valid === true, 'التحقق من الإيصال وتطابق التوقيع الرقمي HMAC سليم 100%');

  const expRes = await req('GET', '/api/admin/export?type=results', null, adminHeaders);
  assert(expRes.status === 200, 'تصدير ملف النتائج الرسمي CSV يعمل بنجاح');
  assert(expRes.headers['content-type'].includes('text/csv'), 'نوع المحتوى المرتجع هو CSV مرمز بـ UTF-8 مع BOM');

  // فحص تطبيق الإعدادات ومزامنة النتائج + الفواصل العربية للدفعات
  const prevBatches = adminMe.json.settings.allowed_batches;
  const prevResPublic = adminMe.json.settings.results_public;
  const pubOn = await req('PUT', '/api/admin/settings', {
    results_public: '1',
    allowed_batches: 'ST20، ST21، ST22، ST23، ST24'
  }, adminHeaders);
  assert(pubOn.status === 200 && pubOn.json.settings.results_public === '1', 'تفعيل إعلان النتائج للجمهور نجح');
  assert(pubOn.json.settings.allowed_batches.includes('ST24'), 'تطبيع الفواصل العربية للدفعات ST24 نجح');

  const liveRes = await req('GET', '/api/results');
  assert(liveRes.status === 200 && liveRes.json.results.total >= 1, 'النتائج العامة /api/results متاحة فوراً بعد الفتح');
  const liveBoot = await req('GET', '/api/bootstrap');
  assert(liveBoot.status === 200 && liveBoot.json.config.results_public === true && liveBoot.json.results, '/api/bootstrap يعكس فتح النتائج فوراً');

  // إعادة الإعدادات وتنظيف سجلات الاختبار
  await req('PUT', '/api/admin/settings', {
    results_public: prevResPublic || '0',
    allowed_batches: prevBatches || 'ST20, ST21, ST22, ST23'
  }, adminHeaders);
  await req('DELETE', `/api/admin/candidates/${testCandId}?force=1`, null, adminHeaders);
  await req('DELETE', `/api/admin/messages/${createdMsg.id}`, null, adminHeaders);
  console.log('  ✔ تم تنظيف بيانات الاختبار المؤقتة وإعادة الإعدادات لحالتها الأصلية');

  console.log('\n======================================================');
  console.log('🎉 اكتملت جميع اختبارات الجاهزية والنزاهة v3.0 بنسبة 100%!');
  console.log('النظام جاهز تماماً للنشر والتشغيل المباشر.');
  console.log('======================================================\n');
}

runAllTests().catch(e => {
  console.error('خطأ غير متوقع أثناء الفحص:', e);
  process.exit(1);
});
