/* ============================================================
   جمعية الحاسوب – IUA | لوحة التحكم الرئاسية الشاملة v3.0
   ============================================================ */
'use strict';
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
let TOKEN = localStorage.getItem('csa_admin_token') || sessionStorage.getItem('iua_token') || '';

function toast(msg, type = 'ok') {
  const wrap = $('#toast-wrap');
  if (!wrap) return;
  wrap.innerHTML = '';
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .35s'; el.style.opacity = '0';
    setTimeout(() => el.remove(), 360);
  }, 3600);
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = iso => {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
  } catch { return iso; }
};

async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      method: opts.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {}),
        ...(opts.headers || {})
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
  } catch {
    throw Object.assign(new Error('تعذّر الاتصال بخادم النظام. يرجى التأكد من تشغيل الخادم.'), { status: 0 });
  }
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && path !== '/api/admin/login') {
    logoutLocal();
    throw new Error('انتهت الجلسة، سجّل الدخول مجدداً');
  }
  if (!res.ok) {
    const err = new Error(data.error || 'حدث خطأ في العملية');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ============================================================
   نافذة التأكيد التنفيذية المخصصة (بديل confirm المتصفح)
   ============================================================ */
function askConfirm(title, message, okLabel = 'تأكيد التنفيذ') {
  return new Promise((resolve) => {
    const bg = $('#adminConfirmModal');
    if (!bg) return resolve(false);
    $('#admCfTitle').textContent = title;
    $('#admCfMsg').textContent = message;
    $('#admCfOk').textContent = okLabel;
    bg.classList.add('open');

    const cleanup = (val) => {
      bg.classList.remove('open');
      $('#admCfOk').removeEventListener('click', onOk);
      $('#admCfCancel').removeEventListener('click', onCancel);
      bg.removeEventListener('click', onBg);
      resolve(val);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBg = (e) => { if (e.target === bg) cleanup(false); };

    $('#admCfOk').addEventListener('click', onOk);
    $('#admCfCancel').addEventListener('click', onCancel);
    bg.addEventListener('click', onBg);
  });
}

/* ============================================================
   تسجيل الدخول وإظهار كلمة المرور
   ============================================================ */
$('#toggleLoginPw')?.addEventListener('click', () => {
  const inp = $('#loginPass');
  if (!inp) return;
  const isPw = inp.type === 'password';
  inp.type = isPw ? 'text' : 'password';
  $('#toggleLoginPw').textContent = isPw ? '🙈' : '👁️';
});

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#loginBtn'), err = $('#loginErr');
  err.textContent = '';
  btn.disabled = true; btn.textContent = 'جارِ التحقق…';
  try {
    const r = await api('/api/admin/login', { method: 'POST', body: { password: $('#loginPass').value } });
    TOKEN = r.token;
    localStorage.setItem('csa_admin_token', TOKEN);
    sessionStorage.setItem('iua_token', TOKEN);
    enterApp();
  } catch (ex) {
    err.textContent = ex.message;
    btn.disabled = false; btn.textContent = 'دخول لغرفة الرئاسة';
    $('#loginPass').value = ''; $('#loginPass').focus();
  }
});

function logoutLocal() {
  TOKEN = '';
  localStorage.removeItem('csa_admin_token');
  sessionStorage.removeItem('iua_token');
  $('#adminApp').classList.remove('on');
  $('#loginVeil').classList.remove('hide');
}
$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/api/admin/logout', { method: 'POST' }); } catch {}
  logoutLocal();
  toast('تم تسجيل الخروج بأمان', 'ok');
});

async function enterApp() {
  $('#loginVeil').classList.add('hide');
  $('#adminApp').classList.add('on');
  try {
    const me = await api('/api/admin/me');
    applySettings(me.settings);
    renderKpis(me.stats);
  } catch (ex) { toast(ex.message, 'err'); }
  loadAll();
}

function checkDefaultPw() {
  api('/api/admin/security').then(r => {
    const banner = $('#pwBanner');
    if (banner) banner.classList.toggle('hidden', !r.security.defaultPasswordInUse);
    const b = $('#bSec');
    if (b) b.classList.toggle('hidden', !r.security.defaultPasswordInUse);
  }).catch(() => {});
}

/* ============================================================
   التنقل بين الصفحات
   ============================================================ */
const PAGE_META = {
  dash:    ['نظرة عامة', 'ملخص الحالة التشغيلية والإحصائيات لحظياً'],
  cands:   ['إدارة المرشحين', 'مراجعة الترشيحات، الإضافة اليدوية، التعديل، والاعتماد الدستوري'],
  votes:   ['الأصوات والنتائج', 'الفرز المتقدم وسجل المصوّتين والتواقيع المشفّرة و IP'],
  msgs:    ['الردود والبلاغات', 'إدارة رسائل واستفسارات الطلاب وإصدار الردود المرجعية'],
  audit:   ['سجل الإجراءات و IP', 'التدقيق الجنائي الكامل لكافة العمليات في المنصة'],
  security:['مركز الأمان', 'فحص الحماية، الجلسات الموقّعة، ورصد المحاولات الفاشلة'],
  export:  ['التصدير والمحاضر', 'إصدار المحاضر الرسمية A4 وتصدير الجداول الموثقة'],
  settings:['الإعدادات والمزامنة', 'تحكم كامل بالهوية والضوابط والمواعيد مع المزامنة اللحظية']
};
$$('.side .nav-i[data-p]').forEach(a => a.addEventListener('click', () => goPage(a.dataset.p)));
$$('[data-go]').forEach(b => b.addEventListener('click', () => goPage(b.dataset.go)));

function goPage(p) {
  $$('.side .nav-i').forEach(x => x.classList.toggle('on', x.dataset.p === p));
  $$('.pg').forEach(s => s.classList.toggle('hidden', s.id !== 'p-' + p));
  const m = PAGE_META[p] || ['غرفة التحكم', ''];
  $('#pageTitle').textContent = m[0];
  $('#pageSub').textContent = m[1];
  if (p === 'votes') loadVotes();
  if (p === 'msgs') loadMessages();
  if (p === 'audit') loadAudit();
  if (p === 'cands') loadCandidates();
  if (p === 'security') loadSecurity();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ============================================================
   التحديث العام والمؤشرات الحية
   ============================================================ */
async function loadAll() {
  try {
    const [st, cfg] = await Promise.all([api('/api/admin/stats'), api('/api/admin/me')]);
    if (!isSettingsDirty) applySettings(cfg.settings);
    renderCmdStrip(cfg.settings);
    renderKpis(st);
  } catch {}
  checkDefaultPw();
  loadCandidates();
  loadAudit();
}
$('#refreshBtn').addEventListener('click', () => { loadAll(); toast('تم تحديث البيانات بنجاح', 'ok'); });

function renderCmdStrip(s) {
  const v = $('#cmdVoting'), n = $('#cmdNom'), r = $('#cmdRes'), a = $('#cmdAuto'), b = $('#cmdBanner');
  const dl = s.voting_deadline || '';
  const dlPassed = dl ? Date.now() > new Date(dl).getTime() : false;
  if (v) {
    if (s.voting_open === '1' && dlPassed) {
      v.className = 'cmd-pill danger';
      v.textContent = '⛔ الاقتراع: متوقف (موعد منتهٍ)';
    } else {
      const on = s.voting_open === '1';
      v.className = 'cmd-pill ' + (on ? 'live' : 'warn');
      v.textContent = on ? '● الاقتراع: مفتوح' : '○ الاقتراع: مغلق';
    }
  }
  if (n) {
    const on = s.nominations_open === '1';
    n.className = 'cmd-pill ' + (on ? 'live' : '');
    n.textContent = on ? '● الترشيح: مفتوح' : '○ الترشيح: مغلق';
  }
  if (r) {
    const on = s.results_public === '1';
    r.className = 'cmd-pill ' + (on ? 'live' : '');
    r.textContent = on ? '● النتائج: معلنة للجمهور' : '○ النتائج: سرية';
  }
  if (a) {
    const on = s.auto_approve === '1';
    a.className = 'cmd-pill ' + (on ? 'warn' : '');
    a.textContent = on ? '● الاعتماد التلقائي: مفعّل' : '○ الاعتماد: يدوي';
  }
  if (b) {
    const on = s.banner_enabled === '1';
    b.className = 'cmd-pill ' + (on ? 'warn' : '');
    b.textContent = on ? '● التنبيه العاجل: نشط' : '○ التنبيه العاجل: معطّل';
  }
}

function renderKpis(s) {
  $('#kpiBox').innerHTML = `
    <div class="kpi"><b>${s.candidatesTotal}</b><span>إجمالي الترشيحات</span></div>
    <div class="kpi ${s.candidatesPending ? 'warn' : ''}"><b>${s.candidatesPending}</b><span>بانتظار المراجعة</span></div>
    <div class="kpi"><b>${s.candidatesApproved}</b><span>مرشح معتمد</span></div>
    <div class="kpi"><b>${s.votesTotal}</b><span>إجمالي الأصوات</span></div>
    <div class="kpi"><b>${s.uniqueIps}</b><span>عناوين IP مختلفة</span></div>
    <div class="kpi ${s.messagesNew ? 'warn' : ''}"><b>${s.messagesNew}</b><span>رسائل جديدة</span></div>`;

  const bc = $('#bCand'), bm = $('#bMsg');
  if (bc) {
    if (s.candidatesPending > 0) { bc.textContent = s.candidatesPending; bc.classList.remove('hidden'); }
    else bc.classList.add('hidden');
  }
  if (bm) {
    if (s.messagesNew > 0) { bm.textContent = s.messagesNew; bm.classList.remove('hidden'); }
    else bm.classList.add('hidden');
  }

  const batchList = Array.isArray(s.byBatch) && s.byBatch.length
    ? s.byBatch
    : [{ batch: 'ST20', votes: s.votesST20 || 0 }, { batch: 'ST21', votes: s.votesST21 || 0 }, { batch: 'ST22', votes: s.votesST22 || 0 }];

  const activeBatches = typeof s.activeBatchCount === 'number'
    ? s.activeBatchCount
    : batchList.filter(b => b.votes > 0).length;

  $('#voteKpi').innerHTML = `
    <div class="kpi"><b>${s.votesTotal}</b><span>إجمالي الأصوات</span></div>
    <div class="kpi"><b>${s.votesLast24h || 0}</b><span>أصوات آخر 24 ساعة</span></div>
    <div class="kpi"><b>${activeBatches}</b><span>دفعات مشارِكة</span></div>
    <div class="kpi"><b>${s.uniqueIps}</b><span>شبكات IP مسجّلة</span></div>
    <div class="kpi"><b>${s.auditTotal}</b><span>إجراء موثّق</span></div>`;

  renderBatchChart(s, batchList);
  renderDeviceTelemetry(s);
}

function renderBatchChart(s, batchList) {
  const box = $('#batchChart');
  if (!box) return;
  const max = Math.max(...batchList.map(r => r.votes), 1);
  const top = batchList.slice().sort((a, b) => b.votes - a.votes)[0];
  box.innerHTML = `
    <div style="display:grid;gap:12px">
      ${batchList.map(r => `
        <div style="display:grid;grid-template-columns:64px 1fr 64px;gap:12px;align-items:center">
          <span class="tag blue" style="justify-self:start">${esc(r.batch)}</span>
          <div class="bar" style="margin:0;height:12px"><i style="width:${Math.round(r.votes / max * 100)}%"></i></div>
          <b style="font-variant-numeric:tabular-nums;text-align:left">${r.votes}</b>
        </div>`).join('')}
    </div>
    <p class="mini" style="margin-top:14px">الإجمالي: <b>${s.votesTotal}</b> صوت · أعلى مشاركة: <b>${top ? esc(top.batch) : '—'}</b></p>`;
}

function renderDeviceTelemetry(s) {
  const box = $('#deviceStatsBox');
  if (!box) return;
  const dev = s.deviceBreakdown || { mobile: 0, desktop: 0 };
  const total = dev.mobile + dev.desktop;
  const mobPct = total ? Math.round((dev.mobile / total) * 100) : 0;
  const deskPct = total ? 100 - mobPct : 0;
  box.innerHTML = `
    <div style="display:grid;gap:12px">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span style="font-size:.86rem;font-weight:700">📱 الهواتف الذكية</span>
        <b>${dev.mobile} (${mobPct}%)</b>
      </div>
      <div class="bar" style="height:10px;background:var(--bg-elevated);border-radius:99px;overflow:hidden;border:1px solid var(--border)">
        <i style="display:block;height:100%;width:${mobPct}%;background:var(--brand);border-radius:99px"></i>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span style="font-size:.86rem;font-weight:700">💻 الحواسيب المكتبية</span>
        <b>${dev.desktop} (${deskPct}%)</b>
      </div>
      <div class="bar" style="height:10px;background:var(--bg-elevated);border-radius:99px;overflow:hidden;border:1px solid var(--border)">
        <i style="display:block;height:100%;width:${deskPct}%;background:#3B82F6;border-radius:99px"></i>
      </div>
      <p class="mini" style="margin-top:4px">إجمالي أصوات آخر 24 ساعة: <b>${s.votesLast24h || 0}</b> صوت</p>
    </div>`;
}

/* ============================================================
   إدارة المرشحين + البحث + الإضافة اليدوية
   ============================================================ */
let candFilter = 'all';
let candBatchFilter = 'all';
let candSearchQuery = '';
let cachedCands = [];

$('#candTabs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  $$('#candTabs button').forEach(x => x.classList.remove('on'));
  b.classList.add('on');
  candFilter = b.dataset.s;
  loadCandidates();
});

$('#adminCandSearch')?.addEventListener('input', e => {
  candSearchQuery = e.target.value.trim().toLowerCase();
  renderCandidatesTable();
});
$('#adminCandBatchFilter')?.addEventListener('change', e => {
  candBatchFilter = e.target.value;
  renderCandidatesTable();
});
$('#approveAllPendingBtn')?.addEventListener('click', async () => {
  const pendingList = cachedCands.filter(c => c.status === 'pending');
  if (!pendingList.length) return;
  const ok = await askConfirm(
    'اعتماد كافة الترشيحات المعلّقة',
    `سيتم اعتماد ${pendingList.length} مرشحاً في الانتظار وإظهارهم فوراً في بوابة التصويت.`,
    `اعتماد الكل (${pendingList.length})`
  );
  if (!ok) return;
  const btn = $('#approveAllPendingBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ جارِ الاعتماد…'; }
  try {
    for (const c of pendingList) {
      await api(`/api/admin/candidates/${c.id}`, { method: 'PATCH', body: { status: 'approved' } });
    }
    notifyConfigUpdated();
    toast(`تم اعتماد ${pendingList.length} مرشحين بنجاح`, 'ok');
    loadCandidates(); loadAll();
  } catch (ex) {
    toast(ex.message, 'err');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '✓ اعتماد جميع المعلّقين'; }
  }
});

async function loadCandidates() {
  try {
    const r = await api('/api/admin/candidates?status=' + candFilter);
    cachedCands = r.candidates || [];
    updateCandFiltersAndSummary();
    renderCandidatesTable();
  } catch (e) {
    $('#candRows').innerHTML = `<tr><td colspan="8" style="color:var(--danger)">${esc(e.message)}</td></tr>`;
  }
}

function updateCandFiltersAndSummary() {
  const counts = new Map();
  let pendingCnt = 0;
  for (const c of cachedCands) {
    const b = c.batch || 'أخرى';
    counts.set(b, (counts.get(b) || 0) + 1);
    if (c.status === 'pending') pendingCnt++;
  }
  const bulkBtn = $('#approveAllPendingBtn');
  if (bulkBtn) {
    bulkBtn.classList.toggle('hidden', pendingCnt === 0);
    if (pendingCnt > 0) bulkBtn.textContent = `✓ اعتماد المعلّقين (${pendingCnt})`;
  }
  const sel = $('#adminCandBatchFilter');
  const sortedBatches = [...counts.keys()].sort((a, b) => b.localeCompare(a));
  if (sel) {
    sel.innerHTML = `<option value="all">جميع الدفعات (${cachedCands.length})</option>` +
      sortedBatches.map(b => `<option value="${esc(b)}">${esc(b)} (${counts.get(b)})</option>`).join('');
    if ([...sel.options].some(o => o.value === candBatchFilter)) sel.value = candBatchFilter;
    else { sel.value = 'all'; candBatchFilter = 'all'; }
  }
  const sum = $('#adminCandBatchSummary');
  if (sum) {
    sum.innerHTML = sortedBatches.length
      ? sortedBatches.map(b => `<button type="button" class="batch-chip-toggle ${candBatchFilter === b ? 'on' : ''}" data-candsum="${esc(b)}">${esc(b)}: ${counts.get(b)} مرشح</button>`).join('')
      : '';
    sum.querySelectorAll('[data-candsum]').forEach(btn => btn.addEventListener('click', () => {
      candBatchFilter = candBatchFilter === btn.dataset.candsum ? 'all' : btn.dataset.candsum;
      if (sel) sel.value = candBatchFilter;
      updateCandFiltersAndSummary();
      renderCandidatesTable();
    }));
  }
}

function renderCandidatesTable() {
  const rows = cachedCands.filter(c => {
    if (candBatchFilter !== 'all' && (c.batch || 'أخرى') !== candBatchFilter) return false;
    if (!candSearchQuery) return true;
    return (c.name || '').toLowerCase().includes(candSearchQuery) ||
      (c.university_id || '').toLowerCase().includes(candSearchQuery) ||
      (c.department || '').toLowerCase().includes(candSearchQuery) ||
      (c.motto || '').toLowerCase().includes(candSearchQuery);
  });

  if (!rows.length) {
    $('#candRows').innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:28px">لا توجد سجلات مطابقة</td></tr>`;
    return;
  }
  const tag = s => s === 'approved' ? '<span class="tag ok">معتمد</span>'
    : s === 'rejected' ? '<span class="tag rej">مرفوض</span>'
    : '<span class="tag pend">بانتظار</span>';

  $('#candRows').innerHTML = rows.map(c => `
    <tr>
      <td>${tag(c.status)}</td>
      <td>
        <strong>${esc(c.name)}</strong>
        ${c.motto ? `<span class="mini" style="color:var(--gold)">«${esc(c.motto)}»</span>` : ''}
        <span class="tag ok" style="font-size:.66rem;margin-top:4px;display:inline-block">⚖️ أقسم بالله العظيم</span>
        <span class="mini">أُضيف: ${fmtDate(c.created_at)}</span>
      </td>
      <td><span class="mono">${esc(c.university_id)}</span></td>
      <td><span class="tag blue">${esc(c.batch)}</span></td>
      <td><span class="mono">${esc(c.whatsapp)}</span>
        <a class="mini" style="color:var(--brand);font-weight:700" target="_blank"
           href="https://wa.me/${esc(String(c.whatsapp).replace(/[^\d]/g, '').replace(/^0/, '249'))}">↗ واتساب</a></td>
      <td style="max-width:260px">
        <span class="tag pend" style="margin-bottom:4px">الأصوات: ${c.vote_count || 0}</span>
        <span class="mini">${esc((c.qualifications || '').slice(0, 80))}${(c.qualifications || '').length > 80 ? '…' : ''}</span>
      </td>
      <td>
        <span class="mono">${esc(c.ip || '—')}</span>
        ${c.device ? `<span class="tag ${c.device.isMobile ? 'blue' : 'pend'}" style="margin-top:3px;font-size:.68rem;display:inline-block">${esc(c.device.summary)}</span>` : ''}
      </td>
      <td><div class="row-acts">
        ${c.status !== 'approved' ? `<button data-act="approve" data-id="${c.id}">✓ اعتماد</button>` : ''}
        ${c.status !== 'rejected' ? `<button data-act="reject" data-id="${c.id}">✗ رفض</button>` : ''}
        <button data-act="edit" data-id="${c.id}">✎ تعديل</button>
        <button data-act="del" data-id="${c.id}" class="danger">🗑</button>
      </div></td>
    </tr>`).join('');
}

$('#candRows').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.dataset.id, act = b.dataset.act;
  try {
    if (act === 'approve') {
      await api(`/api/admin/candidates/${id}`, { method: 'PATCH', body: { status: 'approved' } });
      notifyConfigUpdated();
      toast('تم اعتماد المرشح بنجاح', 'ok');
    }
    if (act === 'reject') {
      try {
        await api(`/api/admin/candidates/${id}`, { method: 'PATCH', body: { status: 'rejected' } });
      } catch (ex) {
        if (ex.status === 409 && ex.data && ex.data.code === 'HAS_VOTES') {
          const ok = await askConfirm('تأكيد رفض مرشح لديه أصوات', `${ex.message} ستبقى الأصوات في السجل لكن المرشح سيُخفى من النتائج. هل تؤكد الرفض القسري؟`, 'تأكيد الرفض القسري');
          if (!ok) return;
          await api(`/api/admin/candidates/${id}?force=1`, { method: 'PATCH', body: { status: 'rejected' } });
        } else throw ex;
      }
      notifyConfigUpdated();
      toast('تم رفض الترشيح', 'ok');
    }
    if (act === 'del') {
      const ok = await askConfirm('حذف مرشح نهائياً', 'سيتم حذف ملف هذا المرشح نهائياً من النظام ولا يمكن التراجع.', 'نعم، احذف المرشح');
      if (!ok) return;
      try {
        await api(`/api/admin/candidates/${id}`, { method: 'DELETE' });
        toast('تم حذف المرشح', 'ok');
      } catch (ex) {
        if (ex.status === 409 && ex.data && ex.data.code === 'HAS_VOTES') {
          const okForce = await askConfirm('⚠️ تحذير: حذف قسري لمرشح بأصوات', `سيتم حذف ${ex.data.votes} صوت مرتبط بهذا المرشح وتغيير النتائج نهائياً! هل أنت متأكد؟`, 'حذف قسري نهائي');
          if (!okForce) return;
          await api(`/api/admin/candidates/${id}?force=1`, { method: 'DELETE' });
          toast('تم الحذف القسري للمرشح وأصواته', 'ok');
        } else throw ex;
      }
      notifyConfigUpdated();
    }
    if (act === 'edit') return openEdit(id);
    loadCandidates(); loadAll();
  } catch (ex) { toast(ex.message, 'err'); }
});

/* --- مودال التعديل --- */
let editId = null;
async function openEdit(id) {
  try {
    const r = await api('/api/admin/candidates?status=all');
    const c = r.candidates.find(x => x.id === Number(id));
    if (!c) return toast('غير موجود', 'err');
    editId = c.id;
    $('#editTitle').textContent = 'تعديل: ' + c.name;
    $('#editMeta').textContent = `${c.university_id} · ${c.batch} · أُضيف ${fmtDate(c.created_at)} · IP: ${c.ip || '—'}`;
    $('#e-name').value = c.name;
    $('#e-uid').value = c.university_id;
    $('#e-wa').value = c.whatsapp;
    $('#e-dep').value = c.department;
    if ($('#e-motto')) $('#e-motto').value = c.motto || '';
    $('#e-qual').value = c.qualifications;
    $('#e-exp').value = c.experience;
    $('#e-ach').value = c.achievements;
    $('#e-status').value = c.status;
    $('#editModal').classList.add('open');
  } catch (e) { toast(e.message, 'err'); }
}
function closeEdit() { $('#editModal')?.classList.remove('open'); editId = null; }
$('#editClose')?.addEventListener('click', closeEdit);
$('#editCancel')?.addEventListener('click', closeEdit);
$('#editModal')?.addEventListener('click', e => { if (e.target.id === 'editModal') closeEdit(); });
$('#editSave')?.addEventListener('click', async () => {
  if (!editId) return;
  const btn = $('#editSave');
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = 'جارِ الحفظ…';
  try {
    await api(`/api/admin/candidates/${editId}`, { method: 'PATCH', body: {
      name: $('#e-name').value, whatsapp: $('#e-wa').value, department: $('#e-dep').value,
      motto: $('#e-motto') ? $('#e-motto').value : '',
      qualifications: $('#e-qual').value, experience: $('#e-exp').value,
      achievements: $('#e-ach').value, status: $('#e-status').value
    }});
    notifyConfigUpdated();
    toast('تم حفظ التعديلات', 'ok');
    closeEdit(); loadCandidates(); loadAll();
  } catch (e) { toast(e.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = orig; }
});

/* --- مودال إضافة مرشح رسمي جديد --- */
function openAddCandModal() {
  $('#addCandForm')?.reset();
  $('#addCandModal')?.classList.add('open');
}
function closeAddCandModal() { $('#addCandModal')?.classList.remove('open'); }
$('#openAddCandModalBtn')?.addEventListener('click', openAddCandModal);
$('#dashAddCandBtn')?.addEventListener('click', openAddCandModal);
$('#addCandClose')?.addEventListener('click', closeAddCandModal);
$('#addCandCancel')?.addEventListener('click', closeAddCandModal);
$('#addCandModal')?.addEventListener('click', e => { if (e.target.id === 'addCandModal') closeAddCandModal(); });
$('#addCandForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#addCandSubmit');
  btn.disabled = true; btn.textContent = 'جارِ الإضافة…';
  try {
    await api('/api/admin/candidates', {
      method: 'POST',
      body: {
        name: $('#ac-name').value,
        university_id: $('#ac-uid').value,
        whatsapp: $('#ac-wa').value,
        department: $('#ac-dep').value,
        motto: $('#ac-motto').value,
        qualifications: $('#ac-qual').value,
        experience: $('#ac-exp').value,
        achievements: $('#ac-ach').value,
        status: $('#ac-status').value
      }
    });
    notifyConfigUpdated();
    toast('تم إضافة المرشح وتحديث القائمة بنجاح', 'ok');
    closeAddCandModal();
    loadCandidates(); loadAll();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false; btn.textContent = 'اعتماد وإضافة المرشح';
  }
});

/* ============================================================
   الأصوات والنتائج + فلترة IP المكررة
   ============================================================ */
let cachedVotes = [];
let voteSearchQuery = '';
let voteOnlyDupIp = false;
let voteBatchFilter = 'all';
let voteCandFilter = 'all';
let voteRowLimit = 100;

$('#adminVoteSearch')?.addEventListener('input', e => {
  voteSearchQuery = e.target.value.trim().toLowerCase();
  voteRowLimit = 100;
  renderVotesTable();
});
$('#adminVoteBatchFilter')?.addEventListener('change', e => {
  voteBatchFilter = e.target.value;
  voteRowLimit = 100;
  renderVotesTable();
});
$('#adminVoteCandFilter')?.addEventListener('change', e => {
  voteCandFilter = e.target.value;
  voteRowLimit = 100;
  renderVotesTable();
});

$('#voteDupFilterBtn')?.addEventListener('click', () => {
  const btn = $('#voteDupFilterBtn');
  voteOnlyDupIp = !voteOnlyDupIp;
  if (btn) {
    btn.style.background = voteOnlyDupIp ? 'var(--danger-surface)' : '';
    btn.style.color = voteOnlyDupIp ? 'var(--danger)' : '';
    btn.style.borderColor = voteOnlyDupIp ? 'var(--danger)' : '';
  }
  voteRowLimit = 100;
  renderVotesTable();
});

function populateVoteFilters() {
  const bSel = $('#adminVoteBatchFilter');
  const cSel = $('#adminVoteCandFilter');
  if (bSel) {
    const bMap = new Map();
    for (const v of cachedVotes) {
      const b = v.batch || 'أخرى';
      bMap.set(b, (bMap.get(b) || 0) + 1);
    }
    bSel.innerHTML = `<option value="all">جميع الدفعات (${cachedVotes.length})</option>` +
      [...bMap.keys()].sort((a, b) => b.localeCompare(a)).map(b => `<option value="${esc(b)}">${esc(b)} (${bMap.get(b)})</option>`).join('');
    if ([...bSel.options].some(o => o.value === voteBatchFilter)) bSel.value = voteBatchFilter;
    else { bSel.value = 'all'; voteBatchFilter = 'all'; }
  }
  if (cSel) {
    const cMap = new Map();
    for (const v of cachedVotes) {
      if (!v.candidate_id) continue;
      const key = String(v.candidate_id);
      if (!cMap.has(key)) cMap.set(key, { name: v.candidate_name || ('#' + key), count: 0 });
      cMap.get(key).count++;
    }
    cSel.innerHTML = `<option value="all">جميع المرشحين</option>` +
      [...cMap.entries()].sort((a, b) => b[1].count - a[1].count).map(([id, info]) =>
        `<option value="${esc(id)}">${esc(info.name)} (${info.count})</option>`).join('');
    if ([...cSel.options].some(o => o.value === voteCandFilter)) cSel.value = voteCandFilter;
    else { cSel.value = 'all'; voteCandFilter = 'all'; }
  }
}

async function loadVotes() {
  try {
    const r = await api('/api/admin/votes');
    renderAdminResults(r.results);
    cachedVotes = r.votes || [];
    populateVoteFilters();
    renderVotesTable();
  } catch (e) {
    $('#voteRows').innerHTML = `<tr><td colspan="10" style="color:var(--danger)">${esc(e.message)}</td></tr>`;
  }
}

function renderVotesTable() {
  const rows = cachedVotes.filter(v => {
    if (voteOnlyDupIp && Number(v.ip_count) <= 1) return false;
    if (voteBatchFilter !== 'all' && (v.batch || 'أخرى') !== voteBatchFilter) return false;
    if (voteCandFilter !== 'all' && String(v.candidate_id) !== String(voteCandFilter)) return false;
    if (!voteSearchQuery) return true;
    return (v.voter_name || '').toLowerCase().includes(voteSearchQuery) ||
      (v.university_id || '').toLowerCase().includes(voteSearchQuery) ||
      (v.receipt || '').toLowerCase().includes(voteSearchQuery) ||
      (v.candidate_name || '').toLowerCase().includes(voteSearchQuery) ||
      (v.ip || '').toLowerCase().includes(voteSearchQuery);
  });

  const foot = $('#voteTableFooter');
  if (!rows.length) {
    $('#voteRows').innerHTML = `<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:28px">لا توجد أصوات مطابقة</td></tr>`;
    if (foot) foot.innerHTML = '';
    return;
  }

  const visible = rows.slice(0, voteRowLimit);
  $('#voteRows').innerHTML = visible.map((v, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>
        <strong>${esc(v.voter_name)}</strong>
        <span class="tag ok" style="font-size:.66rem;margin-top:3px;display:inline-block">⚖️ أقسم بالله العظيم</span>
      </td>
      <td><span class="mono">${esc(v.university_id)}</span></td>
      <td><span class="tag blue">${esc(v.batch)}</span></td>
      <td>${esc(v.candidate_name || '—')} <span class="mini mono">${esc(v.candidate_uid || '')}</span></td>
      <td style="max-width:210px">
        <span class="mini" style="color:var(--text);font-weight:600;line-height:1.5" title="${esc(v.reason || '')}">
          «${esc(v.reason || 'لم يُذكر')}»
        </span>
      </td>
      <td>
        <span class="mono" style="font-size:.74rem;font-weight:700">${esc(v.receipt || '—')}</span>
        ${v.sig ? `<span class="mini mono" style="color:var(--brand);font-size:.66rem">HMAC: ${esc(v.sig)}</span>` : ''}
      </td>
      <td>
        <span class="mono">${esc(v.ip || '—')}</span>
        ${v.device ? `<span class="tag ${v.device.isMobile ? 'blue' : 'pend'}" style="margin-top:2px;font-size:.68rem;display:block">${esc(v.device.summary)}</span>` : ''}
        ${Number(v.ip_count) > 1 ? `<span class="tag rej" style="margin-top:3px;display:block">⚠️ ${v.ip_count} أصوات من نفس الـ IP</span>` : ''}
      </td>
      <td><span class="mini">${fmtDate(v.created_at)}</span></td>
      <td><div class="row-acts"><button class="danger" data-delvote="${v.id}">إبطال</button></div></td>
    </tr>`).join('');

  if (foot) {
    if (rows.length > visible.length) {
      foot.innerHTML = `<span class="mini">يعرض ${visible.length} من ${rows.length}</span>
        <button type="button" class="btn btn-ghost btn-sm" id="voteShowMoreBtn">عرض المزيد (+100)</button>`;
      $('#voteShowMoreBtn')?.addEventListener('click', () => { voteRowLimit += 100; renderVotesTable(); });
    } else {
      foot.innerHTML = `<span class="mini">إجمالي السجلات المعروضة: ${rows.length}</span>`;
    }
  }
}

$('#voteRows').addEventListener('click', async e => {
  const b = e.target.closest('[data-delvote]'); if (!b) return;
  const ok = await askConfirm('إبطال صوت انتخابي', 'سيتم حذف هذا الصوت والسماح للطالب بالاقتراع مجدداً. هل تؤكد الإبطال؟', 'نعم، أبطل الصوت');
  if (!ok) return;
  try {
    await api('/api/admin/votes/' + b.dataset.delvote, { method: 'DELETE' });
    toast('تم إبطال الصوت', 'ok'); loadVotes(); loadAll();
  } catch (ex) { toast(ex.message, 'err'); }
});

$('#clearVotesBtn').addEventListener('click', async () => {
  const ok1 = await askConfirm('⚠️ مسح كافة الأصوات', 'هل أنت متأكد من مسح جميع الأصوات المسجّلة نهائياً؟ لا يمكن استرجاعها.', 'متابعة');
  if (!ok1) return;
  const ok2 = await askConfirm('تأكيد أخير قاطع', 'سيتم تصفير صندوق الاقتراع بالكامل. هل تريد التنفيذ الآن؟', 'تصفير الصندوق نهائياً');
  if (!ok2) return;
  try {
    const r = await api('/api/admin/votes', { method: 'DELETE' });
    toast(`تم مسح ${r.cleared} صوت`, 'ok'); loadVotes(); loadAll();
  } catch (e) { toast(e.message, 'err'); }
});

function renderAdminResults(res) {
  if (!res || !res.candidates.length) {
    $('#adminResults').innerHTML = `<p style="color:var(--text-muted);padding:14px 0">لا توجد نتائج بعد — لم يُعتمد أي مرشح أو لم تُسجَّل أصوات.</p>`;
    return;
  }
  const max = Math.max(...res.candidates.map(c => c.votes), 1);
  $('#adminResults').innerHTML = `
    <div class="res-list" style="max-width:100%">
      ${res.candidates.map(c => `
        <div class="res-row" style="grid-template-columns:52px 1fr auto">
          <div class="res-rank">${c.rank}</div>
          <div class="res-info">
            <b>${esc(c.name)}</b><span>${esc(c.batch)} · ${esc(c.department || '')}</span>
            <div class="bar"><i style="width:${Math.round(c.votes / max * 100)}%"></i></div>
          </div>
          <div class="res-val"><b>${c.votes}</b><span>${c.percent}%</span></div>
        </div>`).join('')}
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
      ${res.byBatch.map(b => `<span class="tag blue" style="font-size:.82rem;padding:7px 14px">${esc(b.batch)}: ${b.votes} صوت</span>`).join('')}
      <span class="tag ok" style="font-size:.82rem;padding:7px 14px">الإجمالي: ${res.total}</span>
      <span class="tag pend" style="font-size:.82rem;padding:7px 14px">عناوين IP: ${res.integrity.registeredIps}</span>
    </div>`;
}

/* ============================================================
   الرسائل والبلاغات + مودال الرد السريع المخصص
   ============================================================ */
let cachedMsgs = [];
let msgStatusFilter = 'all';
let msgSearchQuery = '';
let replyMsgId = null;

$('#msgTabs')?.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  $$('#msgTabs button').forEach(x => x.classList.remove('on'));
  b.classList.add('on');
  msgStatusFilter = b.dataset.ms;
  renderMessagesList();
});

$('#adminMsgSearch')?.addEventListener('input', e => {
  msgSearchQuery = e.target.value.trim().toLowerCase();
  renderMessagesList();
});

async function loadMessages() {
  try {
    const r = await api('/api/admin/messages');
    cachedMsgs = r.messages || [];
    renderMessagesList();
  } catch (e) {
    $('#msgList').innerHTML = `<p style="color:var(--danger)">${esc(e.message)}</p>`;
  }
}

function renderMessagesList() {
  const rows = cachedMsgs.filter(m => {
    if (msgStatusFilter !== 'all' && m.status !== msgStatusFilter) return false;
    if (!msgSearchQuery) return true;
    return (m.ref || '').toLowerCase().includes(msgSearchQuery) ||
      (m.name || '').toLowerCase().includes(msgSearchQuery) ||
      (m.subject || '').toLowerCase().includes(msgSearchQuery) ||
      (m.body || '').toLowerCase().includes(msgSearchQuery);
  });

  if (!rows.length) {
    $('#msgList').innerHTML = `<p style="color:var(--text-muted);padding:14px 0">لا توجد رسائل في هذا التصنيف.</p>`;
    return;
  }

  $('#msgList').innerHTML = rows.map(m => `
    <div style="border:1px solid var(--border);background:var(--bg-elevated);border-radius:16px;padding:16px 18px;margin-bottom:12px">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
        <strong>${esc(m.name)}</strong>
        ${m.status === 'replied' ? '<span class="tag ok">تم الرد</span>'
          : m.status === 'read' ? '<span class="tag blue">مقروءة</span>'
          : '<span class="tag pend">جديدة</span>'}
        <span class="mini">${fmtDate(m.created_at)}</span>
        <span class="mono" style="font-size:.74rem;color:var(--text-secondary)">${esc(m.ip)}</span>
        ${m.whatsapp ? `<a class="tag blue" target="_blank" href="https://wa.me/${esc(String(m.whatsapp).replace(/[^\d]/g, '').replace(/^0/, '249'))}">واتساب ${esc(m.whatsapp)}</a>` : ''}
        <span class="mini" style="margin-inline-start:auto">مرجع: <b>${esc(m.ref)}</b></span>
      </div>
      ${m.subject ? `<div style="font-weight:800;font-size:.92rem;color:var(--text)">${esc(m.subject)}</div>` : ''}
      <p style="font-size:.9rem;color:var(--text-secondary);white-space:pre-wrap;margin:6px 0">${esc(m.body)}</p>
      ${m.reply ? `<div style="background:var(--brand-surface);border:1px solid var(--brand-border);border-radius:12px;padding:10px 14px;margin-top:8px;font-size:.88rem">
        <b style="color:var(--brand)">الرد الرسمي:</b> ${esc(m.reply)}<span class="mini">${fmtDate(m.replied_at)}</span></div>` : ''}
      <div class="row-acts" style="margin-top:10px">
        <button data-reply="${m.id}">${m.reply ? '✎ تعديل الرد' : '↩ الرد على البلاغ'}</button>
        ${m.status !== 'read' && m.status !== 'replied' ? `<button data-read="${m.id}">✓ تعليم كمقروءة</button>` : ''}
        <button class="danger" data-delmsg="${m.id}">🗑 حذف</button>
      </div>
    </div>`).join('');
}

function openReplyModal(id) {
  const m = cachedMsgs.find(x => x.id === Number(id));
  if (!m) return;
  replyMsgId = m.id;
  $('#replyRefTag').textContent = m.ref;
  $('#replyModalTitle').textContent = 'الرد على: ' + m.name;
  $('#replyModalMeta').textContent = `${m.subject || 'بلاغ / استفسار'} · ${fmtDate(m.created_at)}`;
  $('#replyOrigBody').textContent = m.body;
  $('#replyText').value = m.reply || '';
  $('#replyModal').classList.add('open');
}
function closeReplyModal() { $('#replyModal')?.classList.remove('open'); replyMsgId = null; }
$('#replyClose')?.addEventListener('click', closeReplyModal);
$('#replyCancel')?.addEventListener('click', closeReplyModal);
$('#replyModal')?.addEventListener('click', e => { if (e.target.id === 'replyModal') closeReplyModal(); });
$('#replyPresets')?.addEventListener('click', e => {
  const b = e.target.closest('[data-preset]');
  if (b && $('#replyText')) $('#replyText').value = b.dataset.preset;
});
$('#replySaveBtn')?.addEventListener('click', async () => {
  if (!replyMsgId) return;
  const txt = ($('#replyText')?.value || '').trim();
  if (!txt) return toast('اكتب نص الرد أولاً', 'err');
  try {
    await api('/api/admin/messages/' + replyMsgId, { method: 'PATCH', body: { reply: txt } });
    toast('تم حفظ وإرسال الرد الرسمي بنجاح', 'ok');
    closeReplyModal();
    loadMessages(); loadAll();
  } catch (ex) { toast(ex.message, 'err'); }
});

$('#msgList').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.reply) openReplyModal(b.dataset.reply);
    if (b.dataset.read) {
      await api('/api/admin/messages/' + b.dataset.read, { method: 'PATCH', body: { status: 'read' } });
      loadMessages(); loadAll();
    }
    if (b.dataset.delmsg) {
      const ok = await askConfirm('حذف البلاغ', 'هل تؤكد حذف هذه الرسالة نهائياً؟', 'نعم، احذفها');
      if (!ok) return;
      await api('/api/admin/messages/' + b.dataset.delmsg, { method: 'DELETE' });
      toast('تم حذف الرسالة', 'ok'); loadMessages(); loadAll();
    }
  } catch (ex) { toast(ex.message, 'err'); }
});

/* ============================================================
   سجل الإجراءات مع البحث والتصنيف
   ============================================================ */
let cachedAudit = [];
let auditSearchQuery = '';
let auditActionFilter = 'all';

$('#adminAuditSearch')?.addEventListener('input', e => {
  auditSearchQuery = e.target.value.trim().toLowerCase();
  renderAuditList();
});
$('#auditActionFilter')?.addEventListener('change', e => {
  auditActionFilter = e.target.value;
  renderAuditList();
});

async function loadAudit() {
  try {
    const r = await api('/api/admin/audit?limit=500');
    cachedAudit = r.log || [];
    renderAuditList();
    $('#recentAudit').innerHTML = cachedAudit.slice(0, 8).map(a => `
      <div class="audit-i">
        <span class="t">${fmtDate(a.created_at)}</span>
        <span class="d"><b>${esc(a.action)}</b> — ${esc(a.actor)} · ${esc(a.detail.slice(0, 90))}</span>
        <span class="ip">${esc(a.ip || '—')}</span>
      </div>`).join('') || '<p style="color:var(--text-muted)">لا توجد نشاطات بعد.</p>';
  } catch (e) {
    $('#auditList').innerHTML = `<p style="color:var(--danger)">${esc(e.message)}</p>`;
  }
}

function renderAuditList() {
  const rows = cachedAudit.filter(a => {
    if (auditActionFilter !== 'all') {
      if (auditActionFilter === 'admin_login' && !a.action.includes('login')) return false;
      else if (auditActionFilter !== 'admin_login' && a.action !== auditActionFilter) return false;
    }
    if (!auditSearchQuery) return true;
    return (a.actor || '').toLowerCase().includes(auditSearchQuery) ||
      (a.detail || '').toLowerCase().includes(auditSearchQuery) ||
      (a.action || '').toLowerCase().includes(auditSearchQuery) ||
      (a.ip || '').toLowerCase().includes(auditSearchQuery);
  });

  if (!rows.length) {
    $('#auditList').innerHTML = '<p style="color:var(--text-muted);padding:14px 0">لا توجد سجلات مطابقة.</p>';
    return;
  }
  $('#auditList').innerHTML = rows.map(a => `
    <div class="audit-i">
      <span class="t">${fmtDate(a.created_at)}</span>
      <span class="d"><b>${esc(a.action)}</b> — ${esc(a.actor)}<br>
        <span style="color:var(--text-secondary)">${esc(a.detail)}</span></span>
      <span class="ip">${esc(a.ip || '—')}</span>
    </div>`).join('');
}

/* ============================================================
   مركز الأمان
   ============================================================ */
async function loadSecurity() {
  try {
    const r = await api('/api/admin/security');
    const s = r.security;
    $('#secKpi').innerHTML = `
      <div class="kpi ${s.defaultPasswordInUse ? 'warn' : ''}"><b>${s.defaultPasswordInUse ? '⚠️' : '✓'}</b><span>كلمة المرور ${s.defaultPasswordInUse ? 'الافتراضية — غيّرها' : 'مخصّصة وآمنة'}</span></div>
      <div class="kpi ${s.failedLogins24h ? 'warn' : ''}"><b>${s.failedLogins24h}</b><span>محاولة دخول فاشلة (24س)</span></div>
      <div class="kpi"><b>${s.sessionsCount}</b><span>جلسة نشطة</span></div>
      <div class="kpi"><b>${s.https ? '✓' : '—'}</b><span>HSTS / HTTPS</span></div>`;

    const checks = [
      ['كلمة مرور مخصّصة (ليست الافتراضية)', !s.defaultPasswordInUse, 'settings'],
      ['تخزين بيانات مشترك ودائم (' + (s.storageEngine === 'vercel-blob' ? 'Vercel Private Blob' : 'SQLite') + ')', !!s.persistentStorage, null],
      ['تواقيع الإيصالات والجلسات الرقمية HMAC-SHA256', true, null],
      ['رؤوس حماية: CSP · X-Frame-Options · nosniff', true, null],
      ['منع CSRF: طلبات JSON فقط + CORS محدود', true, null],
      ['تحديد معدّل الطلبات لكل IP', true, null],
      ['حماية النتائج: لا حذف صامت لمرشح له أصوات', true, null],
      ['تسجيل كامل: IP + المتصفح + الوقت لكل إجراء', true, null],
      ['HTTPS/HSTS مفعّل', !!s.https, null]
    ];
    const okCount = checks.filter(c => c[1]).length;
    const score = Math.round((okCount / checks.length) * 100);
    if ($('#secScoreBadge')) {
      $('#secScoreBadge').textContent = `جاهزية الأمان: ${score}%`;
      $('#secScoreBadge').className = 'tag ' + (score >= 85 ? 'ok' : 'pend');
    }

    $('#secChecklist').innerHTML = checks.map(([label, ok, go]) => `
      <div class="audit-i" style="align-items:center">
        <span class="tag ${ok ? 'ok' : 'pend'}" style="min-width:74px;text-align:center">${ok ? '✓ مفعّل' : '⚠ يحتاج'}</span>
        <span class="d">${esc(label)}</span>
        ${go ? `<button class="btn btn-ghost btn-sm" data-go="${go}">معالجة</button>` : ''}
      </div>`).join('');
    $$('#secChecklist [data-go]').forEach(b => b.addEventListener('click', () => goPage(b.dataset.go)));

    const sess = s.sessions || [];
    $('#sessRows').innerHTML = sess.length ? sess.map(x => {
      const cur = s.currentSession && x.created_at === s.currentSession.created_at;
      return `<tr>
        <td>${cur ? '<span class="tag ok">الجلسة الحالية</span>' : '<span class="tag blue">جلسة أخرى</span>'}</td>
        <td><span class="mini">${fmtDate(x.created_at)}</span></td>
        <td><span class="mini">${fmtDate(x.expires_at)}</span></td>
        <td><span class="mono">${esc(x.ip || '—')}</span></td>
      </tr>`;
    }).join('') : `<tr><td colspan="4" style="color:var(--text-muted)">الجلسات تُدار والتحقق يتم تلقائياً عبر التوقيع الرقمي المشفّر (HMAC-SHA256)</td></tr>`;

    $('#failedList').innerHTML = s.failedLogins.length ? s.failedLogins.map(f => `
      <div class="audit-i">
        <span class="t">${fmtDate(f.created_at)}</span>
        <span class="d">${esc(f.detail)}</span>
        <span class="ip">${esc(f.ip || '—')}</span>
      </div>`).join('') : '<p style="color:var(--text-muted)">لا محاولات فاشلة — ممتاز ✓</p>';

    $('#bSec')?.classList.toggle('hidden', !s.defaultPasswordInUse);
    $('#pwBanner')?.classList.toggle('hidden', !s.defaultPasswordInUse);
  } catch (e) {
    $('#secChecklist').innerHTML = `<p style="color:var(--danger)">${esc(e.message)}</p>`;
  }
}
$('#secRefresh').addEventListener('click', loadSecurity);
$('#revokeOthers').addEventListener('click', async () => {
  const ok = await askConfirm('إنهاء الجلسات الأخرى', 'هل تريد إبطال كافة الجلسات النشطة الأخرى والإبقاء على جلستك الحالية فقط؟', 'إنهاء الجلسات');
  if (!ok) return;
  try {
    const r = await api('/api/admin/sessions/revoke-others', { method: 'POST' });
    toast(`تم إنهاء ${r.revoked} جلسة أخرى`, 'ok');
    loadSecurity();
  } catch (e) { toast(e.message, 'err'); }
});

/* ============================================================
   التصدير والمحاضر
   ============================================================ */
$$('[data-export]').forEach(b => b.addEventListener('click', () => doExport(b.dataset.export)));
function doExport(type) {
  if (!TOKEN) return toast('سجّل الدخول أولاً', 'err');
  fetch('/api/admin/export?type=' + type, { headers: { Authorization: 'Bearer ' + TOKEN } })
    .then(r => {
      if (!r.ok) throw new Error('فشل التصدير');
      const disp = r.headers.get('Content-Disposition') || '';
      const m = disp.match(/filename="([^"]+)"/);
      return r.blob().then(b => ({ b, name: m ? m[1] : `iua-${type}.csv` }));
    })
    .then(({ b, name }) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('تم تنزيل الملف: ' + name, 'ok');
    })
    .catch(e => toast(e.message, 'err'));
}
$('#backupBtn').addEventListener('click', async () => {
  try {
    const [c, v, m, a, r] = await Promise.all([
      api('/api/admin/candidates?status=all'), api('/api/admin/votes'),
      api('/api/admin/messages'), api('/api/admin/audit?limit=1000'),
      api('/api/admin/results')
    ]);
    const blob = new Blob([JSON.stringify({
      exported_at: new Date().toISOString(),
      candidates: c.candidates, votes: v.votes, messages: m.messages,
      audit: a.log, results: r.results
    }, null, 2)], { type: 'application/json' });
    const el = document.createElement('a');
    el.href = URL.createObjectURL(blob);
    el.download = 'iua-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(el); el.click(); el.remove();
    toast('تم تنزيل النسخة الاحتياطية', 'ok');
  } catch (e) { toast(e.message, 'err'); }
});

/* ============================================================
   الإعدادات والمزامنة التسلسلية الآمنة (CAS + BroadcastChannel)
   ============================================================ */
let isSettingsDirty = false;
let settingsEditSeq = 0;
let settingsSaveQueue = Promise.resolve();
let lastSyncedSettings = {};

function setSyncBadgeState(state, customMsg) {
  const badge = $('#settingsSyncBadge');
  if (!badge) return;
  if (state === 'dirty') {
    badge.className = 'sync-badge dirty';
    badge.textContent = customMsg || '⏳ جارِ حفظ ومزامنة التعديلات…';
  } else if (state === 'error') {
    badge.className = 'sync-badge err';
    badge.textContent = customMsg || '⚠️ تعذّر الحفظ — أعد المحاولة';
  } else {
    badge.className = 'sync-badge in-sync';
    badge.textContent = customMsg || '✓ جميع الإعدادات متزامنة ومطبقة';
  }
}

function markSettingsDirty(dirty = true) {
  isSettingsDirty = !!dirty;
  if (dirty) settingsEditSeq++;
  setSyncBadgeState(dirty ? 'dirty' : 'in-sync');
}

function deadlineToUtcIso(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const d = new Date(s);
  return isNaN(d.getTime()) ? '' : d.toISOString();
}

function parseBatchesInput(raw) {
  return [...new Set(
    String(raw == null ? '' : raw)
      .split(/[,،;\s\n]+/)
      .map(s => s.trim().toUpperCase().replace(/[^A-Z0-9_\-*<=]/g, ''))
      .filter(Boolean)
  )];
}

function updateBatchesPreview() {
  const inp = $('#set-allowed_batches');
  const prev = $('#batchParsedPreview');
  if (!inp) return;
  const list = parseBatchesInput(inp.value);
  $$('#batchQuickChips .batch-chip-toggle').forEach(btn => {
    btn.classList.toggle('on', list.includes(btn.dataset.batch));
  });
  if (prev) {
    if (list.includes('*') || list.includes('ALL')) {
      prev.innerHTML = '<b style="color:var(--brand)">✓ وضع القبول المفتوح (*): يُسمح بجميع دفعات الكلية ST22, ST21, ST20, ST19... تلقائياً.</b>';
    } else if (list.some(x => /^[A-Z]{1,6}<=\d{1,2}$/.test(x))) {
      const desc = list.map(x => {
        const mr = x.match(/^([A-Z]{1,6})<=(\d{1,2})$/);
        if (mr) {
          const p = mr[1], n = Number(mr[2]);
          return `<b>${esc(x)}</b>: يُقبل ${esc(p)}${mr[2]} وما دونها (${esc(p)}${mr[2]}, ${esc(p)}${String(n - 1).padStart(2, '0')}, ${esc(p)}${String(n - 2).padStart(2, '0')}...) — ويُرفض ${esc(p)}${n + 1} فأعلى`;
        }
        return `<b>${esc(x)}</b>`;
      }).join(' · ');
      prev.innerHTML = `<span style="color:var(--brand)">✓ ${desc}</span>`;
    } else if (list.length) {
      prev.innerHTML = `الدفعات المعتمدة حالياً (${list.length}): <b style="color:var(--brand)">${list.map(esc).join(' · ')}</b>`;
    } else {
      prev.innerHTML = '<b style="color:var(--gold)">⚠️ القائمة فارغة — سيُسمح بأي رقم جامعي صالح البنية!</b>';
    }
  }
}

function updateBannerPreview() {
  const box = $('#previewBannerBox');
  const txt = $('#previewBannerText');
  const ico = $('#previewBannerIcon');
  if (!box || !txt) return;

  const isEnabled = $('#sw-banner-enabled') && $('#sw-banner-enabled').checked;
  const textVal = $('#set-banner_text') ? $('#set-banner_text').value.trim() : '';
  const levelVal = $('#set-banner_level') ? $('#set-banner_level').value : 'info';

  box.className = 'preview-banner-mock ' + levelVal;
  if (!isEnabled) {
    box.style.opacity = '0.55';
    txt.textContent = textVal ? `[معطّل] ${textVal}` : '(شريط التنبيه معطّل حالياً ولن يظهر للطلاب)';
    if (ico) ico.textContent = '⏸️';
  } else {
    box.style.opacity = '1';
    txt.textContent = textVal || 'تنبيه رئاسي رسمي: الدورة الانتخابية مفتوحة للاقتراع الدستوري.';
    if (ico) ico.textContent = levelVal === 'danger' ? '🚨' : (levelVal === 'warning' ? '⚠️' : '🔔');
  }
}

function updateHeroPreview() {
  const t = $('#prevHeroTitle'), b = $('#prevHeroBadge'), s = $('#prevHeroSubBrand'), d = $('#prevHeroDesc');
  if (t) t.textContent = $('#set-hero_title') ? ($('#set-hero_title').value || 'انتخاب رئيس جمعية الحاسوب') : 'انتخاب رئيس جمعية الحاسوب';
  if (b) b.textContent = $('#set-election_dates') ? ($('#set-election_dates').value || '• الدورة الانتخابية مفتوحة') : '• الدورة الانتخابية مفتوحة';
  if (s) {
    const col = $('#set-college_name') ? ($('#set-college_name').value || 'كلية دراسات الحاسوب') : 'كلية دراسات الحاسوب';
    const univ = $('#set-university_name') ? ($('#set-university_name').value || 'IUA') : 'IUA';
    s.textContent = `${col} · ${univ}`;
  }
  if (d) d.textContent = $('#set-hero_subtitle') ? ($('#set-hero_subtitle').value || 'المنصة الرسمية المعتمدة للاقتراع الرئاسي المشفّر.') : 'المنصة الرسمية المعتمدة للاقتراع الرئاسي المشفّر.';
}

function applySettings(s) {
  lastSyncedSettings = { ...s };
  if ($('#sw-voting')) $('#sw-voting').checked = s.voting_open === '1';
  if ($('#sw-nom')) $('#sw-nom').checked = s.nominations_open === '1';
  if ($('#sw-res')) $('#sw-res').checked = s.results_public === '1';
  if ($('#sw-auto')) $('#sw-auto').checked = s.auto_approve === '1';
  if ($('#sw-banner-enabled')) $('#sw-banner-enabled').checked = s.banner_enabled === '1';
  if ($('#set-banner_text')) $('#set-banner_text').value = s.banner_text || '';
  if ($('#set-banner_level')) $('#set-banner_level').value = s.banner_level || 'info';
  if ($('#set-election_title')) $('#set-election_title').value = s.election_title || '';
  if ($('#set-hero_title')) $('#set-hero_title').value = s.hero_title || '';
  if ($('#set-hero_subtitle')) $('#set-hero_subtitle').value = s.hero_subtitle || '';
  if ($('#set-president_statement')) $('#set-president_statement').value = s.president_statement || '';
  if ($('#set-election_dates')) $('#set-election_dates').value = s.election_dates || '';
  if ($('#set-association_name')) $('#set-association_name').value = s.association_name || '';
  if ($('#set-college_name')) $('#set-college_name').value = s.college_name || '';
  if ($('#set-university_name')) $('#set-university_name').value = s.university_name || '';
  if ($('#set-footer_note')) $('#set-footer_note').value = s.footer_note || '';
  if ($('#set-allowed_batches')) $('#set-allowed_batches').value = s.allowed_batches || '';
  if ($('#sw-require-reason')) $('#sw-require-reason').checked = s.require_reason !== '0';
  if ($('#sw-require-oath')) $('#sw-require-oath').checked = s.require_oath !== '0';
  if ($('#set-support_whatsapp')) $('#set-support_whatsapp').value = s.support_whatsapp || '';
  if ($('#set-support_email')) $('#set-support_email').value = s.support_email || '';
  const dl = s.voting_deadline || '';
  if ($('#set-deadline')) $('#set-deadline').value = dl ? toLocalInput(dl) : '';
  renderDeadlineState(dl, s.voting_open);

  updateBannerPreview();
  updateHeroPreview();
  updateBatchesPreview();
  isSettingsDirty = false;
  setSyncBadgeState('in-sync');
}

$$('#settingsSubnav .settings-tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    $$('#settingsSubnav .settings-tab-btn').forEach(b => b.classList.remove('on'));
    btn.classList.add('on');
    const targetPaneId = btn.dataset.setpane;
    $$('#p-settings .settings-pane').forEach(p => p.classList.remove('active'));
    $('#' + targetPaneId)?.classList.add('active');
  });
});

function collectSettingsFormData(keysSubset = null) {
  const all = {
    voting_open: $('#sw-voting') && $('#sw-voting').checked ? '1' : '0',
    nominations_open: $('#sw-nom') && $('#sw-nom').checked ? '1' : '0',
    results_public: $('#sw-res') && $('#sw-res').checked ? '1' : '0',
    auto_approve: $('#sw-auto') && $('#sw-auto').checked ? '1' : '0',
    voting_deadline: $('#set-deadline') ? deadlineToUtcIso($('#set-deadline').value) : '',
    banner_enabled: $('#sw-banner-enabled') && $('#sw-banner-enabled').checked ? '1' : '0',
    banner_text: $('#set-banner_text') ? $('#set-banner_text').value : '',
    banner_level: $('#set-banner_level') ? $('#set-banner_level').value : 'info',
    election_title: $('#set-election_title') ? $('#set-election_title').value : '',
    hero_title: $('#set-hero_title') ? $('#set-hero_title').value : '',
    hero_subtitle: $('#set-hero_subtitle') ? $('#set-hero_subtitle').value : '',
    president_statement: $('#set-president_statement') ? $('#set-president_statement').value : '',
    election_dates: $('#set-election_dates') ? $('#set-election_dates').value : '',
    association_name: $('#set-association_name') ? $('#set-association_name').value : '',
    college_name: $('#set-college_name') ? $('#set-college_name').value : '',
    university_name: $('#set-university_name') ? $('#set-university_name').value : '',
    footer_note: $('#set-footer_note') ? $('#set-footer_note').value : '',
    allowed_batches: $('#set-allowed_batches') ? $('#set-allowed_batches').value : '',
    require_reason: $('#sw-require-reason') && $('#sw-require-reason').checked ? '1' : '0',
    require_oath: $('#sw-require-oath') && $('#sw-require-oath').checked ? '1' : '0',
    support_whatsapp: $('#set-support_whatsapp') ? $('#set-support_whatsapp').value : '',
    support_email: $('#set-support_email') ? $('#set-support_email').value : ''
  };
  if (!keysSubset) return all;
  const sub = {};
  for (const k of keysSubset) if (k in all) sub[k] = all[k];
  return sub;
}

function enqueueSettingsSave(patch, { silent = false, fullRefresh = false, msg = 'تم حفظ وتطبيق التعديلات بنجاح!' } = {}) {
  const mySeq = settingsEditSeq;
  setSyncBadgeState('dirty');
  settingsSaveQueue = settingsSaveQueue.then(async () => {
    const r = await api('/api/admin/settings', { method: 'PUT', body: patch });
    notifyConfigUpdated();
    if (r.settings) {
      lastSyncedSettings = { ...r.settings };
      renderCmdStrip(r.settings);
      if (fullRefresh) applySettings(r.settings);
      else {
        renderDeadlineState(r.settings.voting_deadline || '', r.settings.voting_open);
        if ('allowed_batches' in patch && $('#set-allowed_batches')) {
          $('#set-allowed_batches').value = r.settings.allowed_batches || '';
          updateBatchesPreview();
        }
      }
    }
    if (settingsEditSeq === mySeq) {
      isSettingsDirty = false;
      setSyncBadgeState('in-sync');
    }
    if (!silent) toast(msg, 'ok');
    return r;
  }).catch(err => {
    setSyncBadgeState('error', '⚠️ تعذّر الحفظ: ' + err.message);
    toast(err.message, 'err');
    throw err;
  });
  return settingsSaveQueue;
}

let autoSaveTimer = null;
function triggerAutoSave() {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => { saveDirtyFieldsSilently(); }, 850);
}

async function saveDirtyFieldsSilently() {
  if (!isSettingsDirty) return;
  const all = collectSettingsFormData();
  const diff = {};
  let hasDiff = false;
  for (const [k, v] of Object.entries(all)) {
    if (k === 'voting_deadline') continue; // الموعد يُحفظ حصراً بأزراره المخصصة
    if (String(lastSyncedSettings[k] ?? '') !== String(v)) {
      diff[k] = v;
      hasDiff = true;
    }
  }
  if (!hasDiff) {
    isSettingsDirty = false;
    setSyncBadgeState('in-sync');
    return;
  }
  try { await enqueueSettingsSave(diff, { silent: true }); } catch {}
}

const toggleMap = {
  'sw-voting': 'voting_open',
  'sw-nom': 'nominations_open',
  'sw-res': 'results_public',
  'sw-auto': 'auto_approve',
  'sw-banner-enabled': 'banner_enabled',
  'sw-require-reason': 'require_reason',
  'sw-require-oath': 'require_oath'
};

$$('#p-settings input:not([type="password"]), #p-settings textarea, #p-settings select').forEach(input => {
  if (toggleMap[input.id] || input.id === 'set-deadline') return;
  const onEdit = () => {
    markSettingsDirty(true);
    updateBannerPreview();
    updateHeroPreview();
    updateBatchesPreview();
    triggerAutoSave();
  };
  input.addEventListener('input', onEdit);
  input.addEventListener('change', onEdit);
});

// أزرار الدفعات السريعة وقوالب السنوات في معايير الاقتراع
$('#batchQuickChips')?.addEventListener('click', e => {
  const b = e.target.closest('.batch-chip-toggle');
  if (!b || !$('#set-allowed_batches')) return;
  const code = b.dataset.batch;
  if (code === '*') {
    $('#set-allowed_batches').value = '*';
  } else if (code.includes('<=')) {
    $('#set-allowed_batches').value = code;
  } else {
    const list = parseBatchesInput($('#set-allowed_batches').value).filter(x => x !== '*' && x !== 'ALL' && !x.includes('<='));
    const idx = list.indexOf(code);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(code);
    list.sort((a, b) => b.localeCompare(a));
    $('#set-allowed_batches').value = list.join(', ');
  }
  markSettingsDirty(true);
  updateBatchesPreview();
  triggerAutoSave();
});

$('#batchPresetBtns')?.addEventListener('click', e => {
  const b = e.target.closest('[data-bpreset]');
  if (!b || !$('#set-allowed_batches')) return;
  $('#set-allowed_batches').value = b.dataset.bpreset;
  markSettingsDirty(true);
  updateBatchesPreview();
  triggerAutoSave();
});

function notifyConfigUpdated() {
  try {
    const bc = new BroadcastChannel('csa_channel');
    bc.postMessage({ type: 'CONFIG_UPDATED', timestamp: Date.now() });
    localStorage.setItem('csa_cfg_version', String(Date.now()));
  } catch {}
}

async function saveSettingsKeys(keysSubset, btnEl, msg) {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  const body = collectSettingsFormData(keysSubset);
  const orig = btnEl ? btnEl.textContent : '';
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = '⏳ جارِ الحفظ والتطبيق…'; }
  try {
    await enqueueSettingsSave(body, { silent: false, fullRefresh: !keysSubset, msg });
  } catch {} finally {
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = orig; }
  }
}

$('#saveAllSettingsBtn')?.addEventListener('click', () =>
  saveSettingsKeys(null, $('#saveAllSettingsBtn'), 'تم حفظ وتطبيق كافة الإعدادات على المنصة بنجاح!')
);

function toLocalInput(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function renderDeadlineState(iso, votingOpenVal) {
  const el = $('#deadlineState');
  const conflict = $('#deadlineConflictAlert');
  const passed = iso ? (Date.now() > new Date(iso).getTime()) : false;
  const isManualOpen = (votingOpenVal ?? lastSyncedSettings.voting_open) === '1';
  if (conflict) conflict.classList.toggle('hidden', !(passed && isManualOpen));
  if (!el) return;
  if (!iso) { el.textContent = 'لا يوجد موعد محدد — الإغلاق يدوي من مفتاح «فتح الاقتراع».'; return; }
  el.innerHTML = passed
    ? `<span style="color:var(--danger);font-weight:700">⛔ انتهى الموعد (${fmtDate(iso)}) — التصويت مغلق تلقائياً على مستوى الخادم.</span>`
    : `✓ التصويت مفتوح حتى <b>${fmtDate(iso)}</b> ثم يُغلق تلقائياً.`;
}

$('#saveDeadline').addEventListener('click', async () => {
  const v = $('#set-deadline').value;
  if (v && isNaN(new Date(v).getTime())) return toast('صيغة التاريخ غير صالحة', 'err');
  const iso = deadlineToUtcIso(v);
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  try {
    await enqueueSettingsSave({ voting_deadline: iso }, {
      silent: false, fullRefresh: true,
      msg: iso ? 'تم حفظ موعد إغلاق التصويت' : 'تم مسح الموعد'
    });
  } catch {}
});
$('#clearDeadline').addEventListener('click', async () => {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  try {
    await enqueueSettingsSave({ voting_deadline: '' }, { silent: false, fullRefresh: true, msg: 'تم مسح موعد الإغلاق' });
  } catch {}
});
$('#fixDeadlineConflictBtn')?.addEventListener('click', async () => {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  try {
    await enqueueSettingsSave({ voting_open: '1', voting_deadline: '' }, {
      silent: false, fullRefresh: true,
      msg: 'تم مسح الموعد المنتهي وفتح صندوق الاقتراع للجمهور فوراً!'
    });
  } catch {}
});

Object.keys(toggleMap).forEach(id => {
  const el = $('#' + id);
  if (!el) return;
  el.addEventListener('change', async e => {
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    const key = toggleMap[id];
    const nextVal = e.target.checked ? '1' : '0';
    // إذا حاول المشرف فتح التصويت وهناك موعد نهائي قديم منتهٍ، نعرض تنبيهاً للمعالجة
    if (key === 'voting_open' && nextVal === '1') {
      const dl = lastSyncedSettings.voting_deadline || deadlineToUtcIso($('#set-deadline')?.value || '');
      if (dl && Date.now() > new Date(dl).getTime()) {
        const clearIt = await askConfirm(
          'الموعد النهائي المحدد منتهٍ بالفعل',
          'فتح التصويت لن يظهر للطلاب ما دام الموعد القديم منتهياً. هل تريد مسح الموعد القديم وفتح الصندوق فوراً؟',
          'نعم، امسح الموعد وافتح الاقتراع'
        );
        if (clearIt) {
          try {
            await enqueueSettingsSave({ voting_open: '1', voting_deadline: '' }, {
              silent: false, fullRefresh: true,
              msg: 'تم فتح الاقتراع ومسح الموعد المنتهي بنجاح!'
            });
          } catch { e.target.checked = false; }
          return;
        }
      }
    }
    try {
      await enqueueSettingsSave({ [key]: nextVal }, {
        silent: false, fullRefresh: false,
        msg: 'تم حفظ وتطبيق التغيير على الموقع بنجاح!'
      });
      updateBannerPreview();
    } catch {
      e.target.checked = !e.target.checked;
    }
  });
});

// سيناريوهات المراحل الانتخابية السريعة
$$('.stage-preset-btn').forEach(btn => {
  btn.addEventListener('click', async () => {
    const stage = btn.dataset.stage;
    const map = {
      nomination: {
        title: 'تفعيل مرحلة استقبال الترشيحات',
        desc: 'سيتم فتح باب الترشيح، وإغلاق الاقتراع، وإخفاء النتائج عن الجمهور.',
        patch: { nominations_open: '1', voting_open: '0', results_public: '0' }
      },
      voting: {
        title: 'تفعيل مرحلة الاقتراع المباشر',
        desc: 'سيتم إغلاق الترشيح، وفتح التصويت فوراً (ومسح أي موعد منتهٍ)، وإبقاء النتائج سرية حتى انتهاء الفرز.',
        patch: { nominations_open: '0', voting_open: '1', results_public: '0' }
      },
      results: {
        title: 'إغلاق الصندوق وإعلان النتائج الرسمية',
        desc: 'سيتم إغلاق الترشيح والتصويت نهائياً ونشر منصة النتائج والتتويج للجمهور فوراً.',
        patch: { nominations_open: '0', voting_open: '0', results_public: '1' }
      }
    };
    const cfg = map[stage];
    if (!cfg) return;
    const ok = await askConfirm(cfg.title, cfg.desc, 'تطبيق المرحلة الآن');
    if (!ok) return;
    const patch = { ...cfg.patch };
    if (stage === 'voting' && lastSyncedSettings.voting_deadline && Date.now() > new Date(lastSyncedSettings.voting_deadline).getTime()) {
      patch.voting_deadline = '';
    }
    try {
      await enqueueSettingsSave(patch, { silent: false, fullRefresh: true, msg: `تم تفعيل «${cfg.title}» وتطبيقه على الموقع!` });
    } catch {}
  });
});

$('#saveBanner')?.addEventListener('click', () =>
  saveSettingsKeys(['banner_enabled', 'banner_text', 'banner_level'], $('#saveBanner'), 'تم حفظ وتطبيق الشريط العاجل!')
);
$('#saveTexts')?.addEventListener('click', () =>
  saveSettingsKeys([
    'election_title', 'hero_title', 'hero_subtitle', 'president_statement',
    'election_dates', 'association_name', 'college_name', 'university_name', 'footer_note'
  ], $('#saveTexts'), 'تم حفظ وتطبيق الهوية والميثاق الرئاسي!')
);
$('#saveRules')?.addEventListener('click', () =>
  saveSettingsKeys(['allowed_batches', 'require_reason', 'require_oath'], $('#saveRules'), 'تم حفظ ضوابط ومعايير الاقتراع!')
);
$('#saveContact')?.addEventListener('click', () =>
  saveSettingsKeys(['support_whatsapp', 'support_email'], $('#saveContact'), 'تم حفظ قنوات التواصل الرسمية!')
);

/* ============================================================
   طباعة محضر الانتخابات الرسمي المعتمد (A4)
   ============================================================ */
function printOfficialReport() {
  const w = window.open('', '_blank');
  if (!w) {
    toast('يرجى السماح بالنوافذ المنبثقة في المتصفح لفتح محضر الطباعة الرسمي', 'err');
    return;
  }
  w.document.open();
  w.document.write('<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>جارِ إعداد المحضر...</title></head><body style="font-family:Cairo,Tahoma,sans-serif;padding:40px;text-align:center;color:#0E7A5B"><h3>⏳ جارِ تجميع البيانات وإعداد المحضر الرسمي للطباعة...</h3></body></html>');
  w.document.close();

  Promise.all([
    api('/api/admin/results'),
    api('/api/admin/stats'),
    api('/api/admin/me')
  ]).then(([resData, , meData]) => {
    const res = resData.results;
    const s = meData.settings;
    const univName = s.university_name || 'جامعة إفريقيا العالمية';
    const facName = s.college_name || 'كلية دراسات الحاسوب';
    const assName = s.association_name || 'جمعية الحاسوب';
    const rawBatches = s.allowed_batches || 'ST<=22';
    const batchesLabel = rawBatches === 'ST<=22' ? 'ST22 وما دونها (ST<=22)' : rawBatches;
    const protocolRef = 'CSA-PROT-' + new Date().getFullYear() + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();
    w.document.open();
    w.document.write(`
      <!DOCTYPE html>
      <html lang="ar" dir="rtl">
      <head>
        <meta charset="utf-8">
        <title>المحضر الرسمي لاعتماد نتائج الانتخابات الرئاسية – ${esc(assName)}</title>
        <style>
          @page { size: A4 portrait; margin: 14mm 16mm; }
          * { box-sizing: border-box; }
          body { font-family: 'Cairo', TajawalLocal, Tahoma, sans-serif; padding: 24px; direction: rtl; color: #111827; background: #FFFFFF; line-height: 1.5; font-size: 13px; }
          .doc-frame { border: 2px solid #0E7A5B; padding: 22px; border-radius: 12px; position: relative; background: #fff; }
          .doc-frame::after { content: 'وثيقة رسمية معتمدة'; position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-30deg); font-size: 4rem; font-weight: 900; color: rgba(14, 122, 91, 0.04); pointer-events: none; white-space: nowrap; }
          .hdr { display: flex; align-items: center; justify-content: space-between; border-bottom: 2px solid #0E7A5B; padding-bottom: 14px; margin-bottom: 18px; }
          .hdr-logo { width: 72px; height: 72px; object-fit: contain; }
          .hdr-center { text-align: center; flex: 1; padding: 0 16px; }
          .hdr-center h4 { margin: 0; font-size: 13px; color: #4B5563; font-weight: 600; }
          .hdr-center h2 { margin: 4px 0 2px; font-size: 18px; color: #0E7A5B; font-weight: 800; }
          .hdr-center h3 { margin: 0; font-size: 14px; color: #111827; font-weight: 700; }
          .hdr-center p { margin: 4px 0 0; font-size: 11px; color: #6B7280; }
          .doc-ref-bar { display: flex; align-items: center; justify-content: space-between; background: #F0FDF4; border: 1px solid #BBF7D0; padding: 8px 14px; border-radius: 6px; font-size: 11.5px; margin-bottom: 16px; font-weight: 700; color: #166534; }
          .meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; background: #F9FAFB; border: 1px solid #E5E7EB; padding: 12px; border-radius: 8px; margin-bottom: 18px; }
          .meta-item { display: flex; flex-direction: column; }
          .meta-item span { font-size: 10.5px; color: #6B7280; margin-bottom: 2px; }
          .meta-item b { font-size: 12.5px; color: #111827; }
          .sec-title { font-size: 13.5px; font-weight: 800; color: #0E7A5B; margin: 18px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #E5E7EB; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 12px; }
          th, td { border: 1px solid #D1D5DB; padding: 7px 10px; text-align: right; }
          th { background: #F3F4F6; color: #111827; font-weight: 700; }
          .rank-badge { display: inline-block; padding: 2px 7px; border-radius: 4px; font-weight: 800; font-size: 11px; background: #E5E7EB; }
          .rank-1 { background: #FEF3C7; color: #92400E; border: 1px solid #FCD34D; }
          .legal-statement { background: #F8FAFC; border-right: 3px solid #0E7A5B; padding: 10px 14px; font-size: 11.5px; color: #374151; line-height: 1.6; margin-top: 16px; border-radius: 4px; }
          .sig-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-top: 36px; padding-top: 10px; }
          .sig-card { text-align: center; border: 1px dashed #D1D5DB; padding: 14px 10px; border-radius: 8px; }
          .sig-card b { display: block; font-size: 12.5px; color: #111827; margin-bottom: 2px; }
          .sig-card small { display: block; font-size: 10.5px; color: #6B7280; }
          .sig-line { margin-top: 36px; border-top: 1px solid #9CA3AF; padding-top: 4px; font-size: 10px; color: #4B5563; }
          .print-action-bar { text-align: center; margin-top: 24px; }
          .print-btn { background: #0E7A5B; color: #FFFFFF; border: none; padding: 10px 28px; font-size: 13.5px; font-weight: 700; border-radius: 8px; cursor: pointer; }
          @media print { .print-action-bar { display: none !important; } body { padding: 0; } }
        </style>
      </head>
      <body>
        <div class="doc-frame">
          <div class="hdr">
            <img src="/logo.png" alt="شعار جمعية الحاسوب" class="hdr-logo">
            <div class="hdr-center">
              <h4>جمهورية السودان · ${esc(univName)}</h4>
              <h2>${esc(facName)} – أمانة الشؤون العلمية والطلابية</h2>
              <h3>محضر اعتماد النتائج النهائية لانتخابات رئيس ${esc(assName)}</h3>
              <p>الدورة الانتخابية الرسمية · وثيقة رسمية صادرة عن المنصة المشفرة</p>
            </div>
            <img src="/logo.png" alt="شعار الجامعة" class="hdr-logo">
          </div>
          <div class="doc-ref-bar">
            <span>رقم القيد الدستوري: ${esc(protocolRef)}</span>
            <span>حالة الاقتراع: ${s.voting_open === '1' ? 'مفتوح رسمياً' : 'مغلق ومحسوم دستورياً'}</span>
            <span>تاريخ الإصدار: ${new Date().toLocaleString('ar-EG')}</span>
          </div>
          <div class="meta-grid">
            <div class="meta-item"><span>إجمالي أصوات المقترعين</span><b>${res.total} صوت أمانة</b></div>
            <div class="meta-item"><span>عناوين IP الفريدة</span><b>${res.integrity.registeredIps} شبكة مؤكدة</b></div>
            <div class="meta-item"><span>سلامة التشفير والتوقيع</span><b style="color:#0E7A5B">HMAC-SHA256 ✓</b></div>
            <div class="meta-item"><span>الدفعات المصرحة</span><b>${esc(batchesLabel)}</b></div>
          </div>
          <div class="sec-title">أولاً: النتائج الرسمية المعتمدة للمرشحين الرئاسيين</div>
          <table>
            <thead><tr><th style="width:10%">الترتيب</th><th>اسم المرشح الرئاسي</th><th style="width:22%">الدفعة والتخصص</th><th style="width:16%">الأصوات</th><th style="width:14%">النسبة</th></tr></thead>
            <tbody>
              ${res.candidates.length ? res.candidates.map((c, i) => `<tr>
                <td style="text-align:center"><span class="rank-badge ${i === 0 ? 'rank-1' : ''}">#${c.rank}</span></td>
                <td><b>${esc(c.name)}</b></td>
                <td>${esc(c.batch)} · ${esc(c.department || 'الحاسوب')}</td>
                <td><b>${c.votes} صوت</b></td>
                <td><b>${c.percent}%</b></td>
              </tr>`).join('') : '<tr><td colspan="5" style="text-align:center;padding:16px">لا توجد أصوات مسجلة حتى الآن.</td></tr>'}
            </tbody>
          </table>
          <div class="sec-title">ثانياً: توزيع المشاركة بحسب الدفعات الأكاديمية</div>
          <table>
            <thead><tr><th>الدفعة</th><th>الأصوات المسجلة</th><th>النسبة من الإجمالي</th><th>مؤشر التحقق</th></tr></thead>
            <tbody>
              ${res.byBatch && res.byBatch.length ? res.byBatch.map(b => `<tr>
                <td><b>${esc(b.batch)}</b></td><td>${b.votes} صوت</td>
                <td>${res.total ? Math.round((b.votes / res.total) * 100) : 0}%</td>
                <td style="color:#166534">✓ مدقّق بالرقم الجامعي</td>
              </tr>`).join('') : '<tr><td colspan="4" style="text-align:center">لا تتوفر إحصائيات للدفعات بعد.</td></tr>'}
            </tbody>
          </table>
          <div class="legal-statement">
            <b>إقرار النزاهة والاعتماد الرئاسي:</b><br>
            نُقرّ نحن اللجنة المشرفة على انتخابات رئيس ${esc(assName)} بأن كافة الأصوات المقيّدة قد خضعت للضوابط الدستورية والقسم الشرعي، ومحصورة على الأرقام الجامعية المعتمدة، مع توثيق التوقيع الرقمي HMAC لكل إيصال.
          </div>
          <div class="sig-grid">
            <div class="sig-card"><b>رئيس جمعية الحاسوب</b><small>المشرف العام على الانتخابات</small><div class="sig-line">الاعتماد والتوقيع</div></div>
            <div class="sig-card"><b>اللجنة العليا للانتخابات</b><small>مقرر لجنة الفرز والنزاهة</small><div class="sig-line">خاتم اللجنة</div></div>
            <div class="sig-card"><b>عمادة ${esc(facName)}</b><small>${esc(univName)}</small><div class="sig-line">المصادقة الإدارية</div></div>
          </div>
        </div>
        <div class="print-action-bar"><button onclick="window.print()" class="print-btn">🖨️ طباعة المحضر الرسمي الآن (A4)</button></div>
      </body>
      </html>
    `);
    w.document.close();
    try { w.focus(); } catch {}
  }).catch(err => {
    try { w.close(); } catch {}
    toast('تعذر توليد المحضر الرسمي: ' + err.message, 'err');
  });
}

$('#printReportBtn')?.addEventListener('click', printOfficialReport);

$('#savePw').addEventListener('click', async () => {
  const o = $('#pw-old').value, n = $('#pw-new').value, n2 = $('#pw-new2').value;
  if (n.length < 8) return toast('كلمة المرور الجديدة 8 أحرف على الأقل', 'err');
  if (n !== n2) return toast('كلمتا المرور غير متطابقتين', 'err');
  try {
    const r = await api('/api/admin/change-password', { method: 'POST', body: { old_password: o, new_password: n } });
    toast(r.message, 'ok');
    $('#pw-old').value = $('#pw-new').value = $('#pw-new2').value = '';
  } catch (e) { toast(e.message, 'err'); }
});

/* ============================================================
   اختصارات لوحة المفاتيح والثيم والإقلاع
   ============================================================ */
addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeEdit(); closeAddCandModal(); closeReplyModal(); }
});

function initAdminTheme() {
  const saved = localStorage.getItem('csa_theme') || 'dark';
  applyAdminTheme(saved);
  const toggleBtn = $('#adminThemeToggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = current === 'dark' ? 'light' : 'dark';
      applyAdminTheme(next);
    });
  }
}
function applyAdminTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('csa_theme', theme);
  const sun = $('#adminThemeToggle .icon-sun');
  const moon = $('#adminThemeToggle .icon-moon');
  if (sun && moon) {
    if (theme === 'dark') { sun.style.display = 'inline'; moon.style.display = 'none'; }
    else { sun.style.display = 'none'; moon.style.display = 'inline'; }
  }
}

(async function boot() {
  initAdminTheme();
  if (TOKEN) {
    try {
      await api('/api/admin/me');
      return enterApp();
    } catch {}
  }
  $('#loginVeil').classList.remove('hide');
  $('#loginPass').focus();
})();
