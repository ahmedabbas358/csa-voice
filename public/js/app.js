/* ============================================================
   جمعية الحاسوب – IUA | منطق البوابة العامة v3.0 (Flagship Platform)
   ============================================================ */
'use strict';

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

function toast(msg, type = 'ok') {
  const wrap = $('#toast-wrap');
  if (!wrap) return;
  wrap.innerHTML = '';
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .35s, transform .35s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(14px)';
    setTimeout(() => el.remove(), 360);
  }, 3600);
}

async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
  } catch {
    throw Object.assign(new Error('تعذّر الاتصال بخادم النظام. يرجى التأكد من تشغيل الخادم وإعادة المحاولة.'), { status: 0 });
  }
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const errorMsg = data.error || (res.status === 404 ? 'المسار غير موجود' : res.status === 500 ? 'خطأ داخلي في الخادم' : 'حدث خطأ في العملية');
    throw Object.assign(new Error(errorMsg), { status: res.status, data });
  }
  return data;
}

let CFG = {};
const normId = v => String(v || '').trim().toUpperCase().replace(/\s+/g, '');
const normPhone = v => String(v || '').replace(/[\s\-().]/g, '');
const validPhone = v => /^\+?\d{9,15}$/.test(normPhone(v));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function allowedBatchesList() {
  const raw = CFG.allowed_batches == null ? 'ST<=22' : CFG.allowed_batches;
  return String(raw)
    .split(/[,،;\s\n]+/)
    .map(s => s.trim().toUpperCase().replace(/[^A-Z0-9_\-*<=]/g, ''))
    .filter(Boolean);
}

function expandDisplayBatches(batches) {
  const out = [];
  for (const b of (batches || [])) {
    if (b === '*' || b === 'ALL') { out.push('ST22', 'ST21', 'ST20', 'ST19'); continue; }
    const mr = b.match(/^([A-Z]{1,6})<=(\d{1,2})$/);
    if (mr) {
      const p = mr[1], mx = Number(mr[2]);
      for (let i = 0; i < 4 && (mx - i) >= 1; i++) out.push(p + String(mx - i).padStart(2, '0'));
      continue;
    }
    out.push(b);
  }
  return [...new Set(out)];
}

function formatAllowedBatchesHuman(batches) {
  if (!batches || batches.length === 0) return 'جميع الأرقام الجامعية الصالحة';
  return batches.map(b => {
    if (b === '*' || b === 'ALL') return 'جميع دفعات الكلية (ST)';
    const mr = b.match(/^([A-Z]{1,6})<=(\d{1,2})$/);
    if (mr) {
      const p = mr[1], n = Number(mr[2]);
      return `${p}${mr[2]} وما دونها (${p}${mr[2]}, ${p}${String(n - 1).padStart(2, '0')}, ${p}${String(n - 2).padStart(2, '0')}…) — و${p}${n + 1} فأعلى مرفوضة`;
    }
    return b;
  }).join(' · ');
}

function explainInvalidId(raw) {
  const id = normId(raw);
  const batches = allowedBatchesList();
  for (const b of batches) {
    const mr = b.match(/^([A-Z]{1,6})<=(\d{1,2})$/);
    if (mr) {
      const [, prefix, maxStr] = mr;
      const m = id.match(new RegExp('^' + prefix + '(\\d{2})'));
      if (m && Number(m[1]) > Number(maxStr)) {
        return `✗ الدفعة ${prefix}${m[1]} غير مصرح لها (المقبول ${prefix}${maxStr} وما دونها رقمياً فقط، والأعلى مرفوض)`;
      }
      return `✗ يجب أن يبدأ الرقم بـ ${prefix} للدفعة ${prefix}${maxStr} وما دونها فقط`;
    }
  }
  return `✗ يجب أن يبدأ الرقم بأحد الدفعات: ${formatAllowedBatchesHuman(batches)}`;
}

function isValidId(raw) {
  const id = normId(raw);
  if (!id || id.length < 5 || id.length > 28) return false;
  if (!/^[A-Z0-9_\-\.]{5,28}$/i.test(id)) return false;
  const batches = allowedBatchesList();
  if (batches.length === 0) return true;
  for (const b of batches) {
    if (b === '*' || b === 'ALL') {
      if (/^ST\d{2}/.test(id) || /^[A-Z]{2,4}\d{2}/.test(id)) return true;
      continue;
    }
    const mr = b.match(/^([A-Z]{1,6})<=(\d{1,2})$/);
    if (mr) {
      const [, prefix, maxStr] = mr;
      const m = id.match(new RegExp('^' + prefix + '(\\d{2})'));
      if (m && Number(m[1]) >= 1 && Number(m[1]) <= Number(maxStr)) return true;
      continue;
    }
    if (id.startsWith(b)) return true;
  }
  return false;
}

function detectBatch(raw) {
  const id = normId(raw);
  const batches = allowedBatchesList().filter(b => b !== '*' && b !== 'ALL' && !b.includes('<=')).slice().sort((a, b) => b.length - a.length);
  for (const b of batches) {
    if (id.startsWith(b)) return b;
  }
  const m = id.match(/^([A-Z]{1,6}\d{2})/);
  return m ? m[1] : id.slice(0, 4);
}

function renderQrHtml(code, size = 112) {
  if (!window.CSA_QR || !code) return '';
  const url = `${location.origin}/?verify=${encodeURIComponent(code)}`;
  return window.CSA_QR.renderSVG(url, { size, quiet: 2, fg: '#0F172A', bg: '#FFFFFF' });
}

/* ---------------- تفاعل القسم بالله العظيم ---------------- */
function bindOathBox(checkId, boxId, badgeId) {
  const check = $('#' + checkId), box = $('#' + boxId), badge = $('#' + badgeId);
  if (!check || !box) return;
  const updateOathUI = () => {
    const sworn = check.checked;
    box.classList.toggle('oath-sworn', sworn);
    if (badge) badge.textContent = sworn ? '✓ أديتُ القسم بالله العظيم' : 'لم يؤدَّ بعد';
  };
  check.addEventListener('change', updateOathUI);
  check.form?.addEventListener('reset', () => setTimeout(updateOathUI, 0));
  updateOathUI();
}
bindOathBox('nomOathCheck', 'nomOathBox', 'nomOathBadge');
bindOathBox('oathCheck', 'voteOathBox', 'voteOathBadge');

/* ---------------- التنقل والقائمة على الجوال ---------------- */
const nav = $('#nav');
const burger = $('#burger');
if (burger) {
  const navLinksEl = $('#navLinks');
  const setMenuOpen = open => {
    navLinksEl.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'إغلاق القائمة' : 'فتح القائمة');
  };
  burger.addEventListener('click', () => setMenuOpen(!navLinksEl.classList.contains('open')));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenuOpen(false); });
  document.addEventListener('click', e => {
    if (!e.target.closest('#nav') && navLinksEl.classList.contains('open')) setMenuOpen(false);
  });
  window.addEventListener('resize', () => { if (innerWidth > 960) setMenuOpen(false); }, { passive: true });
}
$$('#navLinks a').forEach(a => a.addEventListener('click', () => {
  $('#navLinks')?.classList.remove('open');
  burger?.setAttribute('aria-expanded', 'false');
}));
const yrEl = $('#yr');
if (yrEl) yrEl.textContent = new Date().getFullYear();
if ($('#certSealYear')) $('#certSealYear').textContent = new Date().getFullYear();

/* ---------------- إدارة المظهر الداكن والنهاري ---------------- */
function initTheme() {
  const toggleBtn = $('#themeToggle');
  const saved = localStorage.getItem('csa_theme') || 'dark';
  setTheme(saved);
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = cur === 'dark' ? 'light' : 'dark';
      setTheme(next);
      toast(next === 'dark' ? 'الوضع الليلي مفعّل' : 'الوضع النهاري مفعّل', 'ok');
    });
  }
}
function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('csa_theme', theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#070B0A' : '#F3F6F5');
}
initTheme();

try {
  localStorage.removeItem('csa_phone_frame');
  document.body.classList.remove('phone-frame-active');
} catch {}

/* ---------------- مراقبة التمرير والقائمة النشطة ---------------- */
const secs = ['top', 'president', 'candidates', 'vote', 'nominate', 'results', 'verify', 'contact']
  .map(id => document.getElementById(id)).filter(Boolean);
const navAnchors = $$('#navLinks a'), tabAnchors = $$('#tabbar a'), chipAnchors = $$('#appChipsBar a');

function handleScrollNav() {
  if (nav) nav.classList.toggle('scrolled', window.scrollY > 24);
  let cur = 'top';
  for (const s of secs) {
    if (s.getBoundingClientRect().top <= 160) cur = s.id;
  }
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24) {
    cur = 'contact';
  }
  navAnchors.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + cur));
  chipAnchors.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + cur));
  const map = {
    top: '#top',
    president: '#president',
    candidates: '#candidates',
    vote: '#vote',
    nominate: '#vote',
    results: '#top',
    verify: '#verify',
    contact: '#verify'
  };
  tabAnchors.forEach(a => a.classList.toggle('active', a.getAttribute('href') === (map[cur] || '#top')));
}
window.addEventListener('scroll', handleScrollNav, { passive: true });

/* ---------------- الظهور عند التمرير ---------------- */
function revealCheck() {
  let pending = 0;
  $$('.reveal').forEach(el => {
    if (el.classList.contains('in')) return;
    const r = el.getBoundingClientRect();
    if (r.top < innerHeight * 0.94 && r.bottom > -40) el.classList.add('in');
    else pending++;
  });
  return pending;
}
let io = null;
if ('IntersectionObserver' in window) {
  io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }), { threshold: .1 });
  $$('.reveal').forEach(el => io.observe(el));
}
addEventListener('scroll', revealCheck, { passive: true });
addEventListener('resize', revealCheck);
const revealTimer = setInterval(() => { if (revealCheck() === 0) clearInterval(revealTimer); }, 500);
revealCheck();

/* ============================================================
   الإعدادات العامة والهوية والعدّ التنازلي
   ============================================================ */
let cdTimer = null;
let cdExpiredNotified = false;

function startCountdown(iso) {
  const el = $('#voteCountdown');
  const heroCd = $('#heroCountdown');
  const heroVal = $('#heroCountdownVal');
  if (!iso) {
    cdExpiredNotified = false;
    if (el) el.hidden = true;
    if (heroCd) heroCd.hidden = true;
    if (cdTimer) { clearInterval(cdTimer); cdTimer = null; }
    return;
  }
  const end = new Date(iso).getTime();
  if (isNaN(end)) {
    if (el) el.hidden = true;
    if (heroCd) heroCd.hidden = true;
    return;
  }
  if (el) el.hidden = false;
  if (heroCd) heroCd.hidden = false;
  const pad = n => String(n).padStart(2, '0');
  const tick = () => {
    const diff = end - Date.now();
    if (diff <= 0) {
      if (el) { el.classList.add('danger'); el.innerHTML = '⛔ انتهى موعد التصويت الرسمي المعلن'; }
      if (heroCd) heroCd.classList.add('danger');
      if (heroVal) heroVal.textContent = 'مغلق';
      if (cdTimer) { clearInterval(cdTimer); cdTimer = null; }
      if (!cdExpiredNotified) {
        cdExpiredNotified = true;
        CFG.voting_open = false;
        CFG.deadline_passed = true;
        syncVoteGateState();
      }
      return;
    }
    cdExpiredNotified = false;
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    const txt = `${d > 0 ? d + ' يوم · ' : ''}${pad(h)}:${pad(m)}:${pad(s)}`;
    if (el) { el.classList.remove('danger'); el.innerHTML = `⏳ ينتهي التصويت خلال: <b>${txt}</b>`; }
    if (heroCd) heroCd.classList.remove('danger');
    if (heroVal) heroVal.textContent = txt;
  };
  tick();
  if (cdTimer) clearInterval(cdTimer);
  cdTimer = setInterval(tick, 1000);
}

function updateDynamicVoteRulesUI() {
  const reqReason = CFG.require_reason !== false;
  const reqOath = CFG.require_oath !== false;

  const mark = $('#voteReasonReqMark');
  const hint = $('#voteReasonHint');
  if (mark) mark.style.display = reqReason ? 'inline' : 'none';
  if (hint) {
    hint.textContent = reqReason
      ? 'شرط أمانة ملزم: اذكر مبررات الكفاءة (5 أحرف على الأقل).'
      : 'اختياري: يمكنك ذكر سبب اختيارك للمرشح لدعم معايير الشفافية.';
  }

  const oathBox = $('#voteOathBox');
  const oathCheck = $('#oathCheck');
  if (oathBox) oathBox.style.display = reqOath ? '' : 'none';
  if (oathCheck) oathCheck.required = reqOath;

  const cfOath = $('#cfOathState');
  if (cfOath) {
    cfOath.textContent = reqOath ? 'تم أداؤه بالله العظيم ✓' : 'معتمد ضمن ضوابط الدورة ✓';
  }
}

function applyConfigObject(cfgData, { skipResultsReload = false } = {}) {
  CFG = cfgData || {};
  if (CFG.election_title) document.title = CFG.election_title;

  const assocName = CFG.association_name || 'جمعية الحاسوب';
  const colName = CFG.college_name || 'كلية دراسات الحاسوب';
  const univName = CFG.university_name || 'جامعة إفريقيا العالمية';

  if ($('#heroTitle')) {
    const title = CFG.hero_title || 'انتخاب رئيس جمعية الحاسوب';
    $('#heroTitle').innerHTML = `${esc(title)}<br><span class="hero-brand-accent">${esc(colName)} · ${esc(univName)}</span>`;
  }
  if ($('#heroAvatarWrap')) $('#heroAvatarWrap').title = assocName;
  if (CFG.hero_subtitle != null && $('#heroSubtitle')) $('#heroSubtitle').textContent = CFG.hero_subtitle;

  $$('.brand-title').forEach(el => { el.textContent = assocName; });
  $$('.brand-sub').forEach(el => { el.textContent = `${colName} · ${univName}`; });

  if ($('#certUnivName')) $('#certUnivName').textContent = 'جمهورية السودان · ' + univName;
  if ($('#certColName')) $('#certColName').textContent = colName + ' – أمانة الشؤون العلمية والطلابية';
  if ($('#certElecDates')) $('#certElecDates').textContent = (CFG.election_title || 'انتخابات رئاسة جمعية الحاسوب') + (CFG.election_dates ? ' – ' + CFG.election_dates : '');

  if (CFG.election_dates != null && $('#pillDates')) $('#pillDates').textContent = CFG.election_dates || 'الدورة الانتخابية الرسمية';
  if (CFG.president_statement != null && $('#presStatementFull')) $('#presStatementFull').textContent = `«${CFG.president_statement}»`;
  if ($('#footNote')) {
    $('#footNote').textContent = CFG.footer_note || `${assocName} – ${colName}، ${univName}. المنصة التقنية الرسمية للاقتراع الرئاسي المشفّر.`;
  }
  if ($('#footerEditionText')) {
    $('#footerEditionText').textContent = `${CFG.election_title || ('المنصة الرسمية المعتمدة لانتخاب رئيس ' + assocName)} · الإصدار 3.1`;
  }

  const batches = allowedBatchesList();
  const displayBatches = expandDisplayBatches(batches);
  const sampleBatch = displayBatches[0] || 'ST22';
  if ($('#voteId')) $('#voteId').placeholder = `${sampleBatch}XXXXX`;
  if ($('#nomId')) $('#nomId').placeholder = `${sampleBatch}XXXXX`;
  if ($('#allowedBatchesHint')) {
    $('#allowedBatchesHint').textContent = formatAllowedBatchesHuman(batches);
  }
  updateIdBadge('voteId', 'voteIdBadge');
  updateIdBadge('nomId', 'nomIdBadge');

  $('#ph-nom')?.classList.toggle('on', !!CFG.nominations_open);
  $('#ph-rev')?.classList.toggle('on', !!(PUBLIC_STATS.candidates > 0 || CFG.nominations_open || CFG.voting_open || CFG.results_public));
  $('#ph-vote')?.classList.toggle('on', !!CFG.voting_open);
  $('#ph-res')?.classList.toggle('on', !!CFG.results_public);

  const liveTag = $('#teleLiveTag');
  if (liveTag) {
    if (CFG.results_public) liveTag.textContent = 'النتائج معلنة';
    else if (CFG.voting_open) liveTag.textContent = 'الصندوق مفتوح';
    else if (CFG.nominations_open) liveTag.textContent = 'الترشيح متاح';
    else liveTag.textContent = 'مغلق / قيد المراجعة';
  }

  if ($('#nomModeHint')) {
    $('#nomModeHint').textContent = CFG.auto_approve
      ? 'الاعتماد التلقائي مفعّل: يُدرج ملفك مباشرة في قائمة المرشحين بعد استيفاء الشروط.'
      : 'تتم مراجعة وتدقيق معايير الأهلية قبل الاعتماد في قائمة المرشحين.';
  }

  // شريط الإعلانات العاجلة مع احترام إغلاق المستخدم لنفس الإعلان فقط
  const banner = $('#urgentBanner');
  if (banner) {
    const isBannerOn = CFG.banner_enabled === '1' || CFG.banner_enabled === 1 || CFG.banner_enabled === true;
    const bannerSig = `${CFG.banner_level || 'info'}:${CFG.banner_text || ''}`;
    let dismissedSig = '';
    try { dismissedSig = sessionStorage.getItem('csa_banner_dismissed') || ''; } catch {}
    if (isBannerOn && CFG.banner_text && dismissedSig !== bannerSig) {
      banner.style.display = 'block';
      banner.dataset.sig = bannerSig;
      if ($('#urgentBannerText')) $('#urgentBannerText').textContent = CFG.banner_text;
      banner.className = 'app-urgent-banner banner-' + (CFG.banner_level || 'info');
    } else {
      banner.style.display = 'none';
    }
  }

  // قنوات الدعم مع إخفاء أي قناة يتركها المشرف فارغة
  const waLink = $('#supportWaLink');
  const mailLink = $('#supportMailLink');
  const hasWa = !!(CFG.support_whatsapp && String(CFG.support_whatsapp).trim());
  const hasMail = !!(CFG.support_email && String(CFG.support_email).trim());
  if (waLink) {
    if (hasWa) {
      const cleanWa = String(CFG.support_whatsapp).replace(/[^\d+]/g, '');
      waLink.style.display = '';
      waLink.href = `https://wa.me/${cleanWa.replace('+', '')}?text=${encodeURIComponent(`السلام عليكم، استفسار بخصوص انتخابات ${assocName}`)}`;
      if ($('#supportWaText')) $('#supportWaText').textContent = CFG.support_whatsapp;
    } else {
      waLink.style.display = 'none';
    }
  }
  if (mailLink) {
    if (hasMail) {
      mailLink.style.display = '';
      mailLink.href = `mailto:${CFG.support_email}`;
      if ($('#supportMailText')) $('#supportMailText').textContent = CFG.support_email;
    } else {
      mailLink.style.display = 'none';
    }
  }
  if ($('#contactSupportRow')) {
    $('#contactSupportRow').style.display = (hasWa || hasMail) ? '' : 'none';
  }

  updateDynamicVoteRulesUI();
  renderCandidateChips();

  // بوابة الترشيح غير الإتلافية
  const nomNotice = $('#nominateLockedNotice');
  const nomForm = $('#nominateForm');
  const nomSuccess = $('#nominateSuccessContainer');
  const nomMsgEl = $('#nominateLockedMsg');
  const isNomSuccessOpen = nomSuccess && nomSuccess.style.display === 'block';
  if (nomNotice && nomForm && !isNomSuccessOpen) {
    if (!CFG.nominations_open) {
      nomNotice.style.display = 'block';
      nomForm.style.display = 'none';
      if (nomMsgEl) nomMsgEl.textContent = `تم إغلاق باب الترشيح من إدارة ${assocName}.`;
    } else {
      nomNotice.style.display = 'none';
      nomForm.style.display = '';
    }
  }

  syncVoteGateState();
  startCountdown(CFG.voting_deadline);
  checkVoteBtn();
  if (!skipResultsReload) loadResults();
}

async function loadConfig() {
  try {
    const data = await api('/api/config');
    applyConfigObject(data);
  } catch (err) {
    console.warn('loadConfig fallback:', err);
  }
}

function syncVoteGateState() {
  const voteNotice = $('#voteLockedNotice');
  const voteWizard = $('#voteWizard');
  const voteSucc = $('#voteSuccessContainer');
  const voteTitle = $('#voteLockedTitle');
  const voteMsg = $('#voteLockedMsg');
  const localVoted = getLocalVoted();
  if (localVoted && localVoted.receipt) {
    if (voteNotice) voteNotice.style.display = 'none';
    if (voteWizard) voteWizard.style.display = 'none';
    if (voteSucc) {
      voteSucc.style.display = 'block';
      if (!voteSucc.innerHTML.trim()) renderVotedState(localVoted);
    }
    const switchBtn = $('#switchVoterBtn');
    if (switchBtn) switchBtn.style.display = CFG.voting_open === false ? 'none' : '';
    return;
  }
  if (voteSucc) { voteSucc.style.display = 'none'; voteSucc.innerHTML = ''; }
  if (voteNotice && voteWizard) {
    if (CFG.voting_open === false) {
      voteNotice.style.display = 'block';
      voteWizard.style.display = 'none';
      if (voteTitle && voteMsg) {
        if (CFG.deadline_passed) {
          voteTitle.textContent = 'انتهى الموعد الرسمي للاقتراع';
          voteMsg.textContent = 'انتهت المهلة المحددة للاقتراع وأُغلق الصندوق تلقائياً.';
        } else {
          voteTitle.textContent = 'الاقتراع مغلق حالياً';
          voteMsg.textContent = 'سيُفتح الاقتراع في موعده المعتمد من إدارة الجمعية.';
        }
      }
    } else {
      voteNotice.style.display = 'none';
      voteWizard.style.display = '';
    }
  }
}

$('#dismissBanner')?.addEventListener('click', () => {
  const b = $('#urgentBanner');
  if (b) {
    try { if (b.dataset.sig) sessionStorage.setItem('csa_banner_dismissed', b.dataset.sig); } catch {}
    b.style.display = 'none';
  }
});

/* ---------------- الإحصاءات العامة ---------------- */
let PUBLIC_STATS = { candidates: 0, votes: 0, byBatch: [], results_public: false };
function applyStatsObject(s) {
  PUBLIC_STATS = s || { candidates: 0, votes: 0, byBatch: [], results_public: false };
  if ($('#stCands')) $('#stCands').textContent = PUBLIC_STATS.candidates;
  if ($('#stVotes')) {
    if (PUBLIC_STATS.results_public) {
      $('#stVotes').textContent = PUBLIC_STATS.votes;
      if ($('#stVotesLabel')) $('#stVotesLabel').textContent = 'صوت أمانة مسجّل';
    } else {
      $('#stVotes').textContent = 'سجل مشفّر';
      if ($('#stVotesLabel')) $('#stVotesLabel').textContent = 'اقتراع مؤمّن';
    }
  }
  $('#ph-rev')?.classList.toggle('on', !!(PUBLIC_STATS.candidates > 0 || CFG.nominations_open || CFG.voting_open || CFG.results_public));
}
async function loadStats() {
  try {
    applyStatsObject(await api('/api/public-stats'));
  } catch {}
}

/* ============================================================
   دليل المرشحين + الفرز + أداة المقارنة
   ============================================================ */
let CANDIDATES = [];
let candBatch = 'all';
let candDept = 'all';
let candQuery = '';
let candSort = 'newest';
let candLimit = 12;
let COMPARE_IDS = [];
let deepLinkHandled = false;

function renderCandidateChips() {
  const box = $('#candChips');
  if (!box) return;
  const cfgBatches = expandDisplayBatches(allowedBatchesList());
  const candBatches = [...new Set(CANDIDATES.map(c => c.batch).filter(Boolean))];
  const allBatches = [...new Set([...candBatches, ...cfgBatches])].sort((a, b) => b.localeCompare(a));

  let html = `<button class="chip-btn ${candBatch === 'all' ? 'on' : ''}" data-batch="all">الكل (${CANDIDATES.length})</button>`;
  allBatches.forEach(b => {
    const count = CANDIDATES.filter(c => c.batch === b).length;
    if (count > 0 || cfgBatches.includes(b)) {
      html += `<button class="chip-btn ${candBatch === b ? 'on' : ''}" data-batch="${esc(b)}">${esc(b)}${count > 0 ? ` (${count})` : ''}</button>`;
    }
  });
  box.innerHTML = html;

  const deptSel = $('#candDeptFilter');
  if (deptSel) {
    const depts = [...new Set(CANDIDATES.map(c => (c.department || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
    const curVal = deptSel.value || 'all';
    deptSel.innerHTML = `<option value="all">جميع التخصصات (${depts.length})</option>` +
      depts.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    if ([...deptSel.options].some(o => o.value === curVal)) deptSel.value = curVal;
    else { deptSel.value = 'all'; candDept = 'all'; }
  }
}

function applyCandidatesObject(list) {
  CANDIDATES = Array.isArray(list) ? list : [];
  COMPARE_IDS = COMPARE_IDS.filter(id => CANDIDATES.some(c => c.id === id));
  updateCompareDock();
  renderCandidateChips();
  renderCandidateGrid();
  renderPicks();
  if (wizStep === 3 && !pickedCandidate()) {
    goVoteStep(2);
    toast('تم تحديث قائمة المرشحين، يرجى إعادة تأكيد اختيارك', 'ok');
  }
  if (!deepLinkHandled) {
    const deep = new URLSearchParams(location.search).get('c');
    if (deep) {
      const c = CANDIDATES.find(x => String(x.id) === String(deep));
      if (c) { deepLinkHandled = true; setTimeout(() => openModal(c.id), 350); }
    }
  }
}

async function loadCandidates() {
  const grid = $('#candGrid');
  try {
    const data = await api('/api/candidates');
    applyCandidatesObject(data.candidates || []);
  } catch (e) {
    if (grid) grid.innerHTML = `<div class="empty"><b>تعذّر تحميل المرشحين</b>${esc(e.message)}</div>`;
  }
}

function filteredCandidates() {
  const list = CANDIDATES.filter(c => {
    if (candBatch !== 'all' && c.batch !== candBatch) return false;
    if (candDept !== 'all' && (c.department || '').trim() !== candDept) return false;
    if (!candQuery) return true;
    const q = candQuery.toLowerCase();
    return (c.name || '').toLowerCase().includes(q) ||
      (c.department || '').toLowerCase().includes(q) ||
      (c.motto || '').toLowerCase().includes(q) ||
      (c.university_id || '').toLowerCase().includes(q);
  });
  if (candSort === 'oldest') return list.slice().reverse();
  if (candSort === 'name') return list.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
  if (candSort === 'batch') return list.slice().sort((a, b) => (b.batch || '').localeCompare(a.batch || '') || (a.name || '').localeCompare(b.name || '', 'ar'));
  return list;
}

function renderCandCard(c) {
  const inCmp = COMPARE_IDS.includes(c.id);
  return `
  <article class="cand reveal in">
    <div class="cand-top">
      <span class="cand-verified">✓ معتمد بالقسم</span>
      <div class="cand-avatar">${esc((c.name || '?').trim().charAt(0))}</div>
      <span class="cand-batch">${esc(c.batch)}</span>
    </div>
    <div class="cand-body">
      <h3>${esc(c.name)}</h3>
      <div class="cand-meta">
        <span>🎓 ${esc(c.university_id)}</span>
        ${c.department ? `<span>💻 ${esc(c.department)}</span>` : ''}
      </div>
      ${c.motto ? `<div class="cand-motto">«${esc(c.motto)}»</div>` : ''}
      <div class="cand-item">
        <b>المؤهلات العلمية</b>
        ${esc((c.qualifications || '').slice(0, 110))}${(c.qualifications || '').length > 110 ? '…' : ''}
      </div>
      <div class="cand-item">
        <b>الخبرات والأنشطة</b>
        ${esc((c.experience || '').slice(0, 110))}${(c.experience || '').length > 110 ? '…' : ''}
      </div>
      <div class="cand-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-detail="${c.id}">الملف والرؤية</button>
        <button type="button" class="btn btn-primary btn-sm" data-vote="${c.id}">صوّت له</button>
        <button type="button" class="icon-btn cand-cmp-btn ${inCmp ? 'on' : ''}" data-cmp="${c.id}" title="${inCmp ? 'إزالة من المقارنة' : 'إضافة للمقارنة'}" aria-label="إضافة للمقارنة">
          <svg viewBox="0 0 24 24"><path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.17-2.83L3 3"/><path d="m15 9 6-6"/></svg>
        </button>
        <button type="button" class="icon-btn" data-share="${c.id}" title="مشاركة" aria-label="مشاركة ملف المرشح">
          <svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="m8.3 10.8 7.4-4.3M8.3 13.2l7.4 4.3"/></svg>
        </button>
      </div>
    </div>
  </article>`;
}

function renderCandidateGrid() {
  const grid = $('#candGrid');
  const pag = $('#candPagination');
  if (!grid) return;
  const list = filteredCandidates();
  if (!CANDIDATES.length) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><b>لا يوجد مرشحون معتمدون حتى الآن</b>
      كن أول من يترشّح لرئاسة الجمعية بكفاءتك — <a href="#nominate" style="color:var(--brand);font-weight:800">أترشّح الآن</a></div>`;
    if (pag) pag.innerHTML = '';
    return;
  }
  if (!list.length) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><b>لا نتائج مطابقة للبحث أو التصفية</b>جرّب اختيار دفعة أخرى أو مسح نص البحث.</div>`;
    if (pag) pag.innerHTML = '';
    return;
  }

  const visible = list.slice(0, candLimit);
  const distinctBatches = [...new Set(visible.map(c => c.batch))];
  const shouldGroup = candSort === 'batch' || (candBatch === 'all' && distinctBatches.length > 1 && visible.length >= 6);

  if (shouldGroup) {
    const groups = new Map();
    for (const c of visible) {
      const b = c.batch || 'أخرى';
      if (!groups.has(b)) groups.set(b, []);
      groups.get(b).push(c);
    }
    const sortedKeys = [...groups.keys()].sort((a, b) => b.localeCompare(a));
    grid.innerHTML = sortedKeys.map(b => {
      const items = groups.get(b);
      const totalInBatch = list.filter(x => (x.batch || 'أخرى') === b).length;
      return `
        <div class="cand-batch-heading">
          <h4>🎓 مرشحو دفعة ${esc(b)}</h4>
          <span>${totalInBatch} ${totalInBatch === 1 ? 'مرشح' : 'مرشحين'}</span>
        </div>
        ${items.map(renderCandCard).join('')}`;
    }).join('');
  } else {
    grid.innerHTML = visible.map(renderCandCard).join('');
  }

  if (pag) {
    if (list.length > visible.length) {
      pag.innerHTML = `
        <span class="hint">يعرض ${visible.length} من أصل ${list.length} مرشحاً</span>
        <button type="button" class="btn btn-ghost btn-sm" id="candShowMoreBtn">عرض المزيد (+12)</button>
        <button type="button" class="btn btn-ghost btn-sm" id="candShowAllBtn">عرض الكل (${list.length})</button>`;
      $('#candShowMoreBtn')?.addEventListener('click', () => { candLimit += 12; renderCandidateGrid(); });
      $('#candShowAllBtn')?.addEventListener('click', () => { candLimit = list.length + 100; renderCandidateGrid(); });
    } else if (list.length > 12) {
      pag.innerHTML = `<span class="hint">يُعرض جميع المرشحين المطابقين (${list.length})</span>`;
    } else {
      pag.innerHTML = '';
    }
  }
}

$('#candSearch')?.addEventListener('input', e => { candQuery = e.target.value.trim(); candLimit = 12; renderCandidateGrid(); });
$('#candDeptFilter')?.addEventListener('change', e => { candDept = e.target.value; candLimit = 12; renderCandidateGrid(); });
$('#candSort')?.addEventListener('change', e => { candSort = e.target.value; candLimit = 12; renderCandidateGrid(); });
$('#candChips')?.addEventListener('click', e => {
  const b = e.target.closest('.chip-btn');
  if (!b) return;
  $$('#candChips .chip-btn').forEach(x => x.classList.remove('on'));
  b.classList.add('on');
  candBatch = b.dataset.batch;
  candLimit = 12;
  renderCandidateGrid();
});

function toggleCompare(id) {
  const idx = COMPARE_IDS.indexOf(id);
  if (idx >= 0) {
    COMPARE_IDS.splice(idx, 1);
  } else {
    if (COMPARE_IDS.length >= 3) {
      toast('يمكن مقارنة 3 مرشحين كحد أقصى في وقت واحد', 'err');
      return;
    }
    COMPARE_IDS.push(id);
  }
  updateCompareDock();
  renderCandidateGrid();
}

function updateCompareDock() {
  const dock = $('#compareDock');
  const lbl = $('#compareDockLabel');
  if (!dock || !lbl) return;
  if (COMPARE_IDS.length === 0) {
    dock.classList.remove('on');
  } else {
    dock.classList.add('on');
    lbl.textContent = `مقارنة (${COMPARE_IDS.length} من 3 مرشحين)`;
    const openBtn = $('#compareOpenBtn');
    if (openBtn) openBtn.disabled = COMPARE_IDS.length < 2;
  }
}

function openCompareModal() {
  const selected = COMPARE_IDS.map(id => CANDIDATES.find(c => c.id === id)).filter(Boolean);
  if (selected.length < 2) {
    toast('اختر مرشحين اثنين على الأقل للمقارنة', 'err');
    return;
  }
  const wrap = $('#compareTableWrap');
  if (!wrap) return;
  wrap.innerHTML = `
    <table class="compare-table">
      <thead>
        <tr>
          <th>المعيار</th>
          ${selected.map(c => `<td><b style="font-size:15px;color:var(--brand)">${esc(c.name)}</b><br><small style="color:var(--text-secondary)">${esc(c.batch)} · ${esc(c.department || 'الحاسوب')}</small></td>`).join('')}
        </tr>
      </thead>
      <tbody>
        <tr><th>الشعار الانتخابي</th>${selected.map(c => `<td>${c.motto ? '«' + esc(c.motto) + '»' : '—'}</td>`).join('')}</tr>
        <tr><th>المؤهلات العلمية</th>${selected.map(c => `<td>${esc(c.qualifications || '—')}</td>`).join('')}</tr>
        <tr><th>الخبرات القيادية</th>${selected.map(c => `<td>${esc(c.experience || '—')}</td>`).join('')}</tr>
        <tr><th>الرؤية وخطة العمل</th>${selected.map(c => `<td>${esc(c.achievements || '—')}</td>`).join('')}</tr>
        <tr><th>القرار</th>${selected.map(c => `<td><button type="button" class="btn btn-primary btn-sm" data-cmpvote="${c.id}">اختيار للتصويت</button></td>`).join('')}</tr>
      </tbody>
    </table>`;
  $('#compareModal')?.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeCompareModal() {
  $('#compareModal')?.classList.remove('open');
  document.body.style.overflow = '';
}

$('#compareOpenBtn')?.addEventListener('click', openCompareModal);
$('#compareClearBtn')?.addEventListener('click', () => { COMPARE_IDS = []; updateCompareDock(); renderCandidateGrid(); });
$('#cmpClose')?.addEventListener('click', closeCompareModal);
$('#cmpClose2')?.addEventListener('click', closeCompareModal);
$('#compareModal')?.addEventListener('click', e => {
  if (e.target.id === 'compareModal') closeCompareModal();
  const v = e.target.closest('[data-cmpvote]');
  if (v) {
    closeCompareModal();
    selectAndJumpToVote(+v.dataset.cmpvote);
  }
});

function selectAndJumpToVote(candId) {
  selectPick(candId);
  if (CFG.voting_open === false && !getLocalVoted()) {
    toast('تم تحديد المرشح؛ علماً بأن صندوق الاقتراع مغلق حالياً', 'ok');
  } else if (!step1Valid()) {
    goVoteStep(1);
    toast('تم اختيار المرشح، أدخل بياناتك الجامعية أولاً لإكمال التصويت', 'ok');
  } else {
    goVoteStep(3);
  }
  document.getElementById('vote')?.scrollIntoView({ behavior: 'smooth' });
}

$('#candGrid')?.addEventListener('click', e => {
  const d = e.target.closest('[data-detail]');
  const v = e.target.closest('[data-vote]');
  const s = e.target.closest('[data-share]');
  const cmp = e.target.closest('[data-cmp]');
  if (d) openModal(+d.dataset.detail);
  if (cmp) toggleCompare(+cmp.dataset.cmp);
  if (s) {
    const c = CANDIDATES.find(x => x.id === +s.dataset.share);
    if (c) shareCandidate(c);
  }
  if (v) selectAndJumpToVote(+v.dataset.vote);
});

async function shareCandidate(c) {
  const url = `${location.origin}/?c=${c.id}`;
  const assocName = CFG.association_name || 'جمعية الحاسوب';
  const univName = CFG.university_name || 'IUA';
  const text = `مرشح رئاسة ${assocName} – ${univName}: ${c.name} (${c.batch})${c.department ? ' · ' + c.department : ''}`;
  if (navigator.share) {
    try { await navigator.share({ title: `${assocName} – ${univName}`, text, url }); return; } catch {}
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('تم نسخ رابط ملف المرشح بنجاح', 'ok');
  } catch {
    toast('تعذّر النسخ التلقائي — الرابط في شريط المتصفح', 'err');
  }
}

/* ---------------- مودال تفاصيل المرشح ---------------- */
let modalCandId = null;
function openModal(id) {
  const c = CANDIDATES.find(x => x.id === id);
  if (!c) return;
  modalCandId = id;
  $('#mName').textContent = c.name;
  $('#mMeta').innerHTML = `${esc(c.university_id)} · ${esc(c.batch)}${c.department ? ' · ' + esc(c.department) : ''} <span style="display:inline-block;background:var(--brand-surface);border:1px solid var(--brand-border);color:var(--brand);padding:2px 10px;border-radius:99px;font-size:.74rem;font-weight:700;margin-inline-start:6px">⚖️ أقسم بالله العظيم</span>`;
  const mottoEl = $('#mMotto');
  if (mottoEl) {
    if (c.motto) { mottoEl.textContent = `«${c.motto}»`; mottoEl.style.display = 'block'; }
    else { mottoEl.style.display = 'none'; }
  }
  $('#mQual').textContent = c.qualifications || 'لم تُذكر مؤهلات تفصيلية';
  $('#mExp').textContent = c.experience || 'لم تُذكر خبرات سابقة';
  $('#mAch').textContent = c.achievements || 'لم تُذكر رؤية أو خطة عمل مسبقة';
  const cmpBtn = $('#modalCmpBtn');
  if (cmpBtn) {
    cmpBtn.textContent = COMPARE_IDS.includes(c.id) ? '✓ في المقارنة' : '+ مقارنة';
  }
  $('#candModal')?.classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeModal() {
  $('#candModal')?.classList.remove('open');
  document.body.style.overflow = '';
}
$('#modalClose')?.addEventListener('click', closeModal);
$('#modalClose2')?.addEventListener('click', closeModal);
$('#candModal')?.addEventListener('click', e => { if (e.target.id === 'candModal') closeModal(); });
$('#modalCmpBtn')?.addEventListener('click', () => {
  if (!modalCandId) return;
  toggleCompare(modalCandId);
  if ($('#modalCmpBtn')) {
    $('#modalCmpBtn').textContent = COMPARE_IDS.includes(modalCandId) ? '✓ في المقارنة' : '+ مقارنة';
  }
});
$('#modalVote')?.addEventListener('click', () => {
  closeModal();
  if (modalCandId) selectAndJumpToVote(modalCandId);
});
$('#modalShare')?.addEventListener('click', () => {
  const c = CANDIDATES.find(x => x.id === modalCandId);
  if (c) shareCandidate(c);
});
addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeModal(); closeCompareModal(); closeConfirm(); }
});

/* ============================================================
   معالج التصويت الدستوري (3 خطوات + فحص أهلية حي + QR)
   ============================================================ */
let wizStep = 1;
let voteConfirmed = false;

function setWizBar(pct) {
  if ($('#wizBar')) $('#wizBar').style.width = pct + '%';
  $('.wiz-bar')?.setAttribute('aria-valuenow', String(pct));
}

function goVoteStep(n) {
  wizStep = Math.max(1, Math.min(3, n));
  $$('.wiz-pane').forEach(p => p.classList.toggle('on', +p.dataset.pane === wizStep));
  $$('.wiz-step').forEach(s => {
    const k = +s.dataset.step;
    s.classList.toggle('on', k === wizStep);
    s.classList.toggle('done', k < wizStep);
  });
  setWizBar(wizStep === 1 ? 33.33 : wizStep === 2 ? 66.66 : 100);
  if (wizStep === 3) fillSummary();
}

function step1Valid() {
  const name = ($('#voteForm [name=voter_name]') || {}).value || '';
  const uid = normId($('#voteId') ? $('#voteId').value : '');
  return name.trim().length >= 3 && isValidId(uid);
}

function pickedCandidate() {
  const input = $('#pickList input:checked');
  if (!input) return null;
  return CANDIDATES.find(c => String(c.id) === String(input.value)) || null;
}

function fillSummary() {
  const c = pickedCandidate();
  const name = ($('#voteForm [name=voter_name]') || {}).value || '—';
  const uid = normId($('#voteId') ? $('#voteId').value : '');
  const sumEl = $('#wizSummary');
  if (!sumEl) return;
  sumEl.innerHTML = `
    <div class="summary-row"><span>المصوّت:</span><b>${esc(name.trim() || '—')}</b></div>
    <div class="summary-row"><span>الرقم الجامعي:</span><b style="direction:ltr">${esc(uid || '—')}</b></div>
    <div class="summary-row"><span>المرشح المختار:</span><b>${esc(c ? c.name + ' (' + c.batch + ')' : 'لم يتم الاختيار بعد')}</b></div>`;
}

$('#wizNext1')?.addEventListener('click', async () => {
  if (!step1Valid()) {
    toast('أدخل اسمك كاملاً ورقمك الجامعي الصالح وفق الدفعات المعتمدة أولاً', 'err');
    const f = $('#voteForm [name=voter_name]');
    if (f && f.value.trim().length < 3) f.focus();
    else $('#voteId')?.focus();
    return;
  }
  const uid = normId($('#voteId').value);
  const local = getLocalVoted();
  if (local && local.uid === uid) {
    renderVotedState(local);
    toast('لقد قمت بالتصويت مسبقاً بهذا الرقم الجامعي', 'err');
    return;
  }

  // فحص حي مع الخادم للتأكد من عدم التصويت المسبق بالرقم الجامعي
  const btn = $('#wizNext1');
  const pill = $('#voteEligPill');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'جارِ فحص الأهلية…';
  try {
    const elig = await api('/api/check-eligibility?id=' + encodeURIComponent(uid));
    if (!elig.valid) {
      const msg = elig.rejectionReason || explainInvalidId(uid);
      if (pill) { pill.className = 'elig-pill warn'; pill.textContent = msg; }
      toast(msg, 'err');
      return;
    }
    if (elig.alreadyVoted) {
      if (pill) { pill.className = 'elig-pill warn'; pill.textContent = '⛔ هذا الرقم الجامعي أدلى بصوته بالفعل ولا يمكن تكرار الاقتراع.'; }
      toast('هذا الرقم الجامعي صوّت مسبقاً ولا يمكن التصويت مرتين', 'err');
      return;
    }
    if (pill) { pill.className = 'elig-pill ok'; pill.textContent = `✓ طالب مؤهل للانتخاب (${elig.batch})`; }
    goVoteStep(2);
  } catch (err) {
    if (!err || !err.status) goVoteStep(2);
    else toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
});

$('#wizBack2')?.addEventListener('click', () => goVoteStep(1));
$('#wizNext2')?.addEventListener('click', () => {
  if (!step1Valid()) { toast('أكمل بياناتك أولاً', 'err'); goVoteStep(1); return; }
  if (!pickedCandidate()) { toast('اختر المرشح الذي تريد التصويت له', 'err'); return; }
  goVoteStep(3);
});
$('#wizBack3')?.addEventListener('click', () => goVoteStep(2));

function updateIdBadge(inputId, badgeId) {
  const input = $('#' + inputId), badge = $('#' + badgeId);
  if (!input || !badge) return;
  const v = normId(input.value);
  if (input.value !== v) input.value = v;
  const eligEl = inputId === 'voteId' ? $('#voteEligPill') : (inputId === 'nomId' ? $('#nomEligPill') : null);
  if (!v) {
    const sample = expandDisplayBatches(allowedBatchesList());
    badge.textContent = `مقبول: ${sample.slice(0, 3).join(' / ')} وما دونها`;
    badge.className = 'id-badge';
    if (eligEl) eligEl.className = 'elig-pill';
  } else if (isValidId(v)) {
    const b = detectBatch(v);
    badge.textContent = `✓ رقم جامعي صالح (${b})`;
    badge.className = 'id-badge ok';
  } else {
    badge.textContent = explainInvalidId(v);
    badge.className = 'id-badge bad';
    if (eligEl) eligEl.className = 'elig-pill';
  }
}

const _eligTimers = {};
function scheduleEligCheck(inputId, pillId, mode) {
  if (_eligTimers[inputId]) clearTimeout(_eligTimers[inputId]);
  const v = normId($('#' + inputId)?.value || '');
  const pill = $('#' + pillId);
  if (!pill || v.length < 7 || !isValidId(v)) {
    if (pill && v.length < 7) pill.className = 'elig-pill';
    return;
  }
  _eligTimers[inputId] = setTimeout(async () => {
    try {
      const r = await api('/api/check-eligibility?id=' + encodeURIComponent(v));
      if (normId($('#' + inputId)?.value || '') !== v) return;
      if (!r.valid) {
        pill.className = 'elig-pill warn';
        pill.textContent = r.rejectionReason || explainInvalidId(v);
      } else if (mode === 'vote') {
        if (r.alreadyVoted) {
          pill.className = 'elig-pill warn';
          pill.textContent = '⛔ هذا الرقم الجامعي صوّت مسبقاً ولا يمكن تكرار الاقتراع.';
        } else {
          pill.className = 'elig-pill ok';
          pill.textContent = `✓ طالب مؤهل للاقتراع (${r.batch})`;
        }
      } else if (mode === 'nom') {
        if (r.hasNominated) {
          pill.className = 'elig-pill warn';
          pill.textContent = '⛔ يوجد ملف ترشح مسجّل بالفعل لهذا الرقم الجامعي.';
        } else {
          pill.className = 'elig-pill ok';
          pill.textContent = `✓ رقم جامعي مؤهل لتقديم الترشح (${r.batch})`;
        }
      }
    } catch {}
  }, 450);
}

function bindIdField(inputId, badgeId, pillId, mode) {
  const input = $('#' + inputId);
  if (!input) return;
  input.addEventListener('input', () => {
    updateIdBadge(inputId, badgeId);
    scheduleEligCheck(inputId, pillId, mode);
    checkVoteBtn();
  });
  updateIdBadge(inputId, badgeId);
}
bindIdField('nomId', 'nomIdBadge', 'nomEligPill', 'nom');
bindIdField('voteId', 'voteIdBadge', 'voteEligPill', 'vote');

/* قائمة اختيار المرشح داخل الخطوة 2 مع دعم الفرز بالدفعة والتجميع */
let pickBatchFilter = 'all';
let pickSearchQuery = '';

function renderPickBatchChips() {
  const wrap = $('#pickBatchChips');
  if (!wrap) return;
  const batches = [...new Set(CANDIDATES.map(c => c.batch).filter(Boolean))].sort((a, b) => b.localeCompare(a));
  if (batches.length <= 1) {
    wrap.innerHTML = '';
    return;
  }
  let html = `<button type="button" class="chip-btn ${pickBatchFilter === 'all' ? 'on' : ''}" data-pbatch="all">الكل (${CANDIDATES.length})</button>`;
  for (const b of batches) {
    const cnt = CANDIDATES.filter(c => c.batch === b).length;
    html += `<button type="button" class="chip-btn ${pickBatchFilter === b ? 'on' : ''}" data-pbatch="${esc(b)}">${esc(b)} (${cnt})</button>`;
  }
  wrap.innerHTML = html;
}

$('#pickBatchChips')?.addEventListener('click', e => {
  const b = e.target.closest('.chip-btn');
  if (!b) return;
  pickBatchFilter = b.dataset.pbatch;
  renderPickBatchChips();
  renderPicks();
});

function renderPicks() {
  const box = $('#pickList');
  if (!box) return;
  renderPickBatchChips();
  if (!CANDIDATES.length) {
    box.innerHTML = `<div class="empty"><b>لا يوجد مرشحون معتمدون بعد</b>ستظهر القائمة فور اعتماد الترشيحات</div>`;
    return;
  }
  const prevSel = $('#pickList input:checked')?.value;
  const q = pickSearchQuery.toLowerCase();
  const visible = CANDIDATES.filter(c => {
    if (pickBatchFilter !== 'all' && c.batch !== pickBatchFilter) return false;
    if (!q) return true;
    return (c.name || '').toLowerCase().includes(q) ||
      (c.batch || '').toLowerCase().includes(q) ||
      (c.department || '').toLowerCase().includes(q) ||
      (c.motto || '').toLowerCase().includes(q);
  });

  if (!visible.length) {
    box.innerHTML = `<div class="empty"><b>لا يوجد مرشحون مطابقون</b>اختر دفعة أخرى أو امسح كلمة البحث.</div>`;
    return;
  }

  const renderPickItem = c => {
    const sel = String(prevSel) === String(c.id);
    return `
    <label class="pick ${sel ? 'sel' : ''}" data-pick="${c.id}">
      <input type="radio" name="candidate_id" value="${c.id}" ${sel ? 'checked' : ''}>
      <span class="radio"></span>
      <div class="pick-main">
        <b>${esc(c.name)}</b>
        ${c.motto ? `<small>«${esc(c.motto)}»</small>` : ''}
      </div>
      <span class="pick-badge">${esc(c.batch)}${c.department ? ' · ' + esc(c.department) : ''}</span>
      <button type="button" class="pick-info-btn" data-pickinfo="${c.id}" title="عرض الملف والرؤية">السيرة</button>
    </label>`;
  };

  const groups = new Map();
  for (const c of visible) {
    const b = c.batch || 'أخرى';
    if (!groups.has(b)) groups.set(b, []);
    groups.get(b).push(c);
  }
  const sortedBatches = [...groups.keys()].sort((a, b) => b.localeCompare(a));
  if (sortedBatches.length > 1) {
    box.innerHTML = sortedBatches.map(b => {
      const items = groups.get(b);
      return `<div class="pick-group-label"><span>دفعة ${esc(b)}</span><span>${items.length} ${items.length === 1 ? 'مرشح' : 'مرشحين'}</span></div>` +
        items.map(renderPickItem).join('');
    }).join('');
  } else {
    box.innerHTML = visible.map(renderPickItem).join('');
  }

  $$('#pickList .pick').forEach(p => p.addEventListener('change', () => {
    $$('#pickList .pick').forEach(x => x.classList.remove('sel'));
    p.classList.add('sel');
    checkVoteBtn();
  }));
  $$('#pickList [data-pickinfo]').forEach(btn => btn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    openModal(+btn.dataset.pickinfo);
  }));
}

function selectPick(id) {
  let input = $(`#pickList input[value="${id}"]`);
  if (!input && (pickBatchFilter !== 'all' || pickSearchQuery)) {
    pickBatchFilter = 'all';
    pickSearchQuery = '';
    if ($('#pickSearch')) $('#pickSearch').value = '';
    renderPicks();
    input = $(`#pickList input[value="${id}"]`);
  }
  if (input) { input.checked = true; input.dispatchEvent(new Event('change')); }
}

function checkVoteBtn() {
  const btn = $('#voteBtn');
  const next2 = $('#wizNext2');
  const picked = $('#pickList input:checked');
  const reqOath = CFG.require_oath !== false;
  const reqReason = CFG.require_reason !== false;
  const oath = !reqOath || ($('#oathCheck') && $('#oathCheck').checked);
  const idOk = $('#voteId') && isValidId($('#voteId').value);
  const reasonVal = $('#voteReason') ? $('#voteReason').value.trim() : '';
  const reasonOk = !reqReason || reasonVal.length >= 5;

  if ($('#voteReasonCount') && $('#voteReason')) {
    $('#voteReasonCount').textContent = `${$('#voteReason').value.length} / 1500`;
  }
  if (btn) btn.disabled = !(picked && oath && idOk && step1Valid() && reasonOk);
  if (next2) next2.disabled = !picked;
}

document.addEventListener('change', e => {
  if (e.target.id === 'oathCheck') checkVoteBtn();
});
$('#voteReason')?.addEventListener('input', checkVoteBtn);

$('#pickSearch')?.addEventListener('input', e => {
  pickSearchQuery = e.target.value.trim();
  renderPicks();
});

/* ---------------- مودال التأكيد النهائي ---------------- */
function openConfirm() {
  const c = pickedCandidate();
  if (!c) return;
  const reason = $('#voteReason') ? $('#voteReason').value.trim() : '';
  $('#cfName').textContent = $('#voteForm [name=voter_name]').value.trim();
  $('#cfId').textContent = normId($('#voteId').value);
  $('#cfCand').textContent = `${c.name} (${c.batch})`;
  $('#cfReason').textContent = reason ? (reason.length > 60 ? reason.slice(0, 60) + '…' : reason) : 'غير مطلوب بهذه الدورة';
  $('#confirmModal')?.classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeConfirm() {
  $('#confirmModal')?.classList.remove('open');
  document.body.style.overflow = '';
  voteConfirmed = false;
}
$('#cfCancel')?.addEventListener('click', closeConfirm);
$('#confirmModal')?.addEventListener('click', e => { if (e.target.id === 'confirmModal') closeConfirm(); });
$('#cfConfirm')?.addEventListener('click', () => {
  voteConfirmed = true;
  $('#confirmModal')?.classList.remove('open');
  document.body.style.overflow = '';
  $('#voteForm').requestSubmit();
});

/* ============================================================
   إرسال التصويت وشهادة الإيصال + QR Code (بدون إتلاف الـ DOM)
   ============================================================ */
function getLocalVoted() {
  try { return JSON.parse(localStorage.getItem('csa_voted_user') || 'null'); } catch { return null; }
}

window.printCertifiedBallot = function(customData) {
  const d = customData || getLocalVoted() || {};
  const univ = CFG.university_name || 'جامعة إفريقيا العالمية';
  const col = CFG.college_name || 'كلية دراسات الحاسوب';
  const elec = CFG.election_dates || 'انتخابات رئاسة جمعية الحاسوب – الدورة الدستورية';

  if ($('#certUnivName')) $('#certUnivName').textContent = 'جمهورية السودان · ' + univ;
  if ($('#certColName')) $('#certColName').textContent = col + ' – أمانة الشؤون العلمية والطلابية';
  if ($('#certElecDates')) $('#certElecDates').textContent = elec;

  const receiptCode = d.receipt || 'IUA-VOTE-CONFIRMED';
  if ($('#certReceiptCode')) $('#certReceiptCode').textContent = receiptCode;
  if ($('#certVoterName')) $('#certVoterName').textContent = d.name || d.voter_name || d.voter_masked || 'طالب مصوّت معتمد';
  if ($('#certVoterUid')) $('#certVoterUid').textContent = d.uid || d.university_id || (d.batch ? d.batch + '•••' : '—');
  if ($('#certVoterBatch')) $('#certVoterBatch').textContent = d.batch || (d.uid ? detectBatch(d.uid) : 'مؤهل');
  if ($('#certFacultyName')) $('#certFacultyName').textContent = col + ' (' + univ + ')';
  if ($('#certCandName')) $('#certCandName').textContent = d.candName || d.candidate_name || 'المرشح الرئاسي المعتمد';
  if ($('#certReason')) $('#certReason').textContent = '«' + (d.reason || 'الكفاءة والبرنامج القيادي المعتمد') + '»';
  if ($('#certVoteDate')) $('#certVoteDate').textContent = d.date ? new Date(d.date).toLocaleString('ar-EG') : new Date().toLocaleString('ar-EG');
  if ($('#certCryptHash')) {
    $('#certCryptHash').textContent = d.sig ? `HMAC-SHA256: ${d.sig}` : `REF: ${receiptCode}`;
  }
  if ($('#certQrBox')) {
    $('#certQrBox').innerHTML = renderQrHtml(receiptCode, 96);
  }

  document.body.classList.add('printing-cert');
  const cleanup = () => {
    document.body.classList.remove('printing-cert');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(cleanup, 2500);
  window.print();
};

function renderVotedState(voterData) {
  const wrap = $('#voteSuccessContainer');
  const wiz = $('#voteWizard');
  const notice = $('#voteLockedNotice');
  if (!wrap) return;
  if (wiz) wiz.style.display = 'none';
  if (notice) notice.style.display = 'none';
  wrap.style.display = 'block';

  const code = voterData.receipt || 'IUA-VOTE-CONFIRMED';
  const qrSvg = renderQrHtml(code, 114);

  wrap.innerHTML = `
    <div class="confirm-official-card">
      <div class="confirm-official-head">
        <div class="confirm-check-ring">
          <svg viewBox="0 0 24 24"><path d="M4 12.5 9.5 18 20 6.5"/></svg>
        </div>
        <div>
          <h3>تأكيد رسمي: تم قيد صوتك بأمانة</h3>
          <p>${esc(CFG.college_name || 'كلية دراسات الحاسوب')} – ${esc(CFG.association_name || 'جمعية الحاسوب')}</p>
        </div>
        <span class="confirm-badge-ok">✓ صوت معتمد ومشفّر</span>
      </div>

      <div class="receipt-qr-row">
        ${qrSvg ? `<div class="receipt-qr-box" title="امسح الكود للتحقق المباشر من الصوت">${qrSvg}</div>` : ''}
        <div class="receipt-pill-box">
          <span class="receipt-label">رمز الإيصال المعتمد في السجل الدستوري</span>
          <div class="receipt-code-wrap">
            <span class="receipt-code">${esc(code)}</span>
            <button type="button" class="btn btn-ghost btn-sm" id="copyReceiptBtn">نسخ الكود</button>
          </div>
          ${voterData.sig ? `<small style="font-family:monospace;color:var(--brand);margin-bottom:4px">HMAC Signature: ${esc(voterData.sig)}</small>` : ''}
          <small>احتفظ بالإيصال أو امسح رمز QR للتحقق من قيد صوتك في أي وقت.</small>
        </div>
      </div>

      <div class="confirm-data-grid">
        <div class="confirm-data-row"><span>المصوّت:</span><b>${esc(voterData.name)}</b></div>
        <div class="confirm-data-row"><span>الرقم الجامعي:</span><b style="direction:ltr">${esc(voterData.uid)}</b></div>
        <div class="confirm-data-row"><span>المرشح المختار:</span><b>${esc(voterData.candName || 'المرشح المعتمد')}</b></div>
        <div class="confirm-data-row"><span>معيار الكفاءة:</span><b>«${esc(voterData.reason || 'الضوابط المعتمدة')}»</b></div>
        <div class="confirm-data-row"><span>تاريخ الاقتراع:</span><b>${voterData.date ? new Date(voterData.date).toLocaleString('ar-EG') : 'مسجّل رسمياً'}</b></div>
        <div class="confirm-data-row"><span>التحقق الرقمي:</span><b style="color:var(--brand)">مؤكّد التوقيع ✓</b></div>
      </div>

      <div class="confirm-notice">
        🔒 <strong>تم قيد صوتك مشفراً في السجل الرسمي</strong> ولا يمكن الاقتراع مرة أخرى بهذا الرقم الجامعي.
      </div>

      <div class="confirm-actions-row">
        <button type="button" class="btn btn-primary btn-sm" id="printVoteCertBtn">🖨️ طباعة الشهادة الرسمية (A4)</button>
        <a href="#verify" class="btn btn-ghost btn-sm">تدقيق الإيصال</a>
        <button type="button" class="btn btn-ghost btn-sm" id="switchVoterBtn" style="${CFG.voting_open === false ? 'display:none' : ''}">تصويت لطالب آخر بهذا الجهاز</button>
      </div>
    </div>`;

  $('#copyReceiptBtn')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(code); toast('تم نسخ رمز الإيصال بنجاح', 'ok'); } catch {}
  });
  $('#printVoteCertBtn')?.addEventListener('click', () => window.printCertifiedBallot());
  $('#switchVoterBtn')?.addEventListener('click', () => {
    localStorage.removeItem('csa_voted_user');
    voteConfirmed = false;
    pickBatchFilter = 'all';
    pickSearchQuery = '';
    if ($('#pickSearch')) $('#pickSearch').value = '';
    $('#voteForm')?.reset();
    $$('#pickList input[type="radio"]').forEach(r => { r.checked = false; });
    if ($('#voteEligPill')) $('#voteEligPill').className = 'elig-pill';
    if ($('#voteReasonCount')) $('#voteReasonCount').textContent = '0 / 1500';
    if ($('#voteBtn')) {
      $('#voteBtn').textContent = 'تأكيد وتسجيل الصوت نهائياً';
      $('#voteBtn').disabled = true;
    }
    updateIdBadge('voteId', 'voteIdBadge');
    renderPicks();
    goVoteStep(1);
    syncVoteGateState();
    toast('جاهز لاقتراع طالب آخر — كل رقم جامعي مسموح له بصوت واحد فقط', 'ok');
  });
}

$('#voteForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, btn = $('#voteBtn');
  $$('.input,.textarea', f).forEach(x => x.classList.remove('err'));

  const name = f.voter_name.value.trim();
  const uid = normId(f.university_id.value);
  const cand = pickedCandidate();
  const reason = (f.reason ? f.reason.value : '').trim();
  const oath = $('#oathCheck') && $('#oathCheck').checked;
  const reqReason = CFG.require_reason !== false;
  const reqOath = CFG.require_oath !== false;

  if (name.length < 3) {
    goVoteStep(1); f.voter_name.classList.add('err'); f.voter_name.focus();
    toast('اكتب اسمك الكامل', 'err'); return;
  }
  if (!isValidId(uid)) {
    goVoteStep(1); f.university_id.classList.add('err'); f.university_id.focus();
    toast(explainInvalidId(uid), 'err'); return;
  }
  if (!cand) { goVoteStep(2); toast('اختر المرشح الذي تريد التصويت له', 'err'); return; }
  if (reqReason && reason.length < 5) {
    goVoteStep(3);
    if (f.reason) { f.reason.classList.add('err'); f.reason.focus(); }
    toast('يرجى توضيح سبب اختيارك للمرشح بناءً على الكفاءة (5 أحرف على الأقل)', 'err');
    return;
  }
  if (reqOath && !oath) {
    goVoteStep(3);
    toast('يجب أداء القسم بالله العظيم قبل اعتماد الصوت', 'err');
    return;
  }

  if (!voteConfirmed) { openConfirm(); return; }

  const body = {
    voter_name: name,
    university_id: uid,
    candidate_id: cand.id,
    reason,
    oath: !!oath
  };

  btn.disabled = true; btn.textContent = 'جارِ تسجيل صوت الأمانة…';
  try {
    const r = await api('/api/vote', { method: 'POST', body });
    const voterData = {
      uid,
      batch: detectBatch(uid),
      name,
      candName: cand.name,
      candBatch: cand.batch,
      receipt: r.receipt,
      sig: r.sig || '',
      reason: reason || 'اختيار وفق الضوابط الدستورية المعتمدة',
      date: r.created_at || new Date().toISOString()
    };
    localStorage.setItem('csa_voted_user', JSON.stringify(voterData));
    voteConfirmed = false;
    btn.disabled = false;
    btn.textContent = 'تأكيد وتسجيل الصوت نهائياً';
    renderVotedState(voterData);
    document.getElementById('vote')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast('شكراً لك! تم تسجيل صوتك بأمانة وشفافية', 'ok');
    loadStats(); loadResults();
  } catch (err) {
    toast(err.message, 'err');
    btn.disabled = false; btn.textContent = 'تأكيد وتسجيل الصوت نهائياً';
    voteConfirmed = false;
    if (err.status === 409) {
      toast('لا يمكن تكرار التصويت بنفس الرقم الجامعي', 'err');
      goVoteStep(1);
    }
  }
});

/* ============================================================
   نموذج الترشيح الذاتي + حفظ المسودة التلقائي + عدادات الأحرف
   ============================================================ */
const NOM_DRAFT_KEY = 'csa_nom_draft';
function bindNomHelpers() {
  const f = $('#nominateForm');
  if (!f) return;

  const counters = [
    ['nomMotto', 'nomMottoCount', 140],
    ['nomQual', 'nomQualCount', 4000],
    ['nomExp', 'nomExpCount', 4000],
    ['nomAch', 'nomAchCount', 4000]
  ];
  const refreshCounts = () => {
    counters.forEach(([id, cId, max]) => {
      const inp = $('#' + id), cnt = $('#' + cId);
      if (inp && cnt) cnt.textContent = `${inp.value.length} / ${max}`;
    });
  };

  // استعادة المسودة
  try {
    const raw = localStorage.getItem(NOM_DRAFT_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      let hasData = false;
      ['name', 'university_id', 'whatsapp', 'department', 'motto', 'qualifications', 'experience', 'achievements'].forEach(k => {
        if (d[k] && f[k]) { f[k].value = d[k]; hasData = true; }
      });
      if (hasData && $('#nomDraftBadge')) $('#nomDraftBadge').style.display = 'inline';
      updateIdBadge('nomId', 'nomIdBadge');
      if (d.university_id) scheduleEligCheck('nomId', 'nomEligPill', 'nom');
    }
  } catch {}
  refreshCounts();

  f.addEventListener('input', () => {
    refreshCounts();
    const draft = {};
    ['name', 'university_id', 'whatsapp', 'department', 'motto', 'qualifications', 'experience', 'achievements'].forEach(k => {
      if (f[k]) draft[k] = f[k].value;
    });
    try { localStorage.setItem(NOM_DRAFT_KEY, JSON.stringify(draft)); } catch {}
  });
}
bindNomHelpers();

$('#nominateForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, btn = $('#nomBtn');
  $$('.input,.textarea', f).forEach(x => x.classList.remove('err'));

  const body = {
    name: f.name.value,
    university_id: f.university_id.value,
    whatsapp: f.whatsapp.value,
    department: f.department.value,
    motto: f.motto ? f.motto.value : '',
    qualifications: f.qualifications.value,
    experience: f.experience.value,
    achievements: f.achievements.value,
    oath: $('#nomOathCheck') && $('#nomOathCheck').checked
  };

  let bad = null;
  if (body.name.trim().length < 3) bad = [f.name, 'اكتب اسمك الكامل'];
  else if (!isValidId(body.university_id)) bad = [f.university_id, explainInvalidId(body.university_id)];
  else if (!validPhone(body.whatsapp)) bad = [f.whatsapp, 'رقم الواتساب غير صحيح'];
  else if (body.qualifications.trim().length < 10) bad = [f.qualifications, 'اذكر مؤهلاتك العلمية والتقنية بتفصيل (10 أحرف على الأقل)'];
  else if (body.experience.trim().length < 10) bad = [f.experience, 'اذكر خبراتك وأنشطتك بتفصيل (10 أحرف على الأقل)'];
  else if (!body.oath) bad = [$('#nomOathCheck'), 'يجب أداء القسم بالله بأنك ترشّح نفسك بأمانة وصدق'];

  if (bad) {
    if (bad[0] && bad[0].classList) { bad[0].classList.add('err'); bad[0].focus(); }
    toast(bad[1], 'err');
    return;
  }

  btn.disabled = true; btn.textContent = 'جارِ إرسال طلب الترشيح…';
  try {
    const r = await api('/api/nominate', { method: 'POST', body });
    try { localStorage.removeItem(NOM_DRAFT_KEY); } catch {}
    if ($('#nomDraftBadge')) $('#nomDraftBadge').style.display = 'none';

    const succ = $('#nominateSuccessContainer');
    f.style.display = 'none';
    if (succ) {
      succ.style.display = 'block';
      succ.innerHTML = `
        <div class="success">
          <div class="ring"><svg viewBox="0 0 24 24"><path d="M4 12.5 9.5 18 20 6.5"/></svg></div>
          <h3>تم استلام ملف ترشيحك بنجاح!</h3>
          <p>${esc(r.message)}</p>
          <span class="ref">${esc(normId(body.university_id))}</span>
          <div style="margin-top:18px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
            <a href="#candidates" class="btn btn-ghost">تصفّح قائمة المرشحين</a>
            <a href="#top" class="btn btn-primary">الرئيسية</a>
          </div>
        </div>`;
    }
    $('#nominateCard')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast('تم إرسال الترشيح بنجاح', 'ok');
    loadStats(); loadCandidates();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false; btn.textContent = 'إرسال ملف الترشح';
  }
});

/* ============================================================
   إعلان النتائج ومنصة التتويج (مع تصفية حسب الدفعة/السنة للعدد الكبير)
   ============================================================ */
let lastResultsObj = null;
let resBatchFilter = 'all';

function renderResultsData(results) {
  const box = $('#resultsBox');
  if (!box) return;
  lastResultsObj = results;

  if (!CFG.results_public) {
    box.innerHTML = `
      <div class="res-locked">
        <div class="big">🔒</div>
        <b>النتائج الرسمية قيد الحصر والفرز</b>
        <p style="margin-top:8px;line-height:1.8">ستُتاح منصة النتائج ونسب الاقتراع وتتويج الرئيس القادم فور اعتمادها وإعلانها رسمياً من رئاسة الجمعية بعد اكتمال الفرز.</p>
      </div>`;
    return;
  }

  if (!results || !results.candidates.length) {
    box.innerHTML = `<div class="res-locked"><div class="big">⏳</div>
      <b>النتائج الرسمية مفتوحة — لا توجد أصوات أو مرشحون معتمدون بعد</b>
      <p style="margin-top:8px;line-height:1.8">ستظهر أشرطة التصويت ومنصة التتويج مباشرة فور اعتماد مرشحين وتسجيل الأصوات.</p></div>`;
    return;
  }

  const candBatches = [...new Set(results.candidates.map(c => c.batch).filter(Boolean))].sort((a, b) => b.localeCompare(a));
  if (resBatchFilter !== 'all' && !candBatches.includes(resBatchFilter)) resBatchFilter = 'all';
  const shown = resBatchFilter === 'all'
    ? results.candidates
    : results.candidates.filter(c => c.batch === resBatchFilter);

  const max = Math.max(...shown.map(c => c.votes), 1);
  const top = shown.slice(0, 3);
  const podOrder = ['pod-1', 'pod-2', 'pod-3'];
  const podium = top.map((c, i) => `
    <div class="pod ${podOrder[i]}">
      ${i === 0 ? '<span class="crown">👑</span>' : ''}
      <div class="avatar">${esc((c.name || '?').trim().charAt(0))}</div>
      <b>${esc(c.name)}</b>
      <span>${esc(c.batch)}${c.department ? ' · ' + esc(c.department) : ''}</span>
      <div class="votes">${c.votes}</div>
      <div class="pct">${c.percent}%</div>
    </div>`).join('');

  const batchFilterHtml = candBatches.length > 1 ? `
    <div class="res-filter-bar" id="resBatchChips">
      <button type="button" class="chip-btn ${resBatchFilter === 'all' ? 'on' : ''}" data-rb="all">الترتيب العام (${results.candidates.length})</button>
      ${candBatches.map(b => {
        const cnt = results.candidates.filter(c => c.batch === b).length;
        return `<button type="button" class="chip-btn ${resBatchFilter === b ? 'on' : ''}" data-rb="${esc(b)}">${esc(b)} (${cnt})</button>`;
      }).join('')}
    </div>` : '';

  box.innerHTML = `
    <div class="res-total">
      <b>${results.total}</b><span>إجمالي الأصوات المسجّلة بأمانة</span>
      <div class="batch-chips">
        ${results.byBatch.map(b => `<span class="chip">${esc(b.batch)} · ${b.votes} صوت</span>`).join('')}
      </div>
    </div>
    ${batchFilterHtml}
    <div class="podium">${podium}</div>
    <div class="res-list">
      ${shown.map((c, idx) => `
        <div class="res-row">
          <div class="res-rank">${resBatchFilter === 'all' ? c.rank : (idx + 1)}</div>
          <div class="res-info">
            <b>${esc(c.name)}</b>
            <span>${esc(c.batch)}${c.department ? ' · ' + esc(c.department) : ''}</span>
            <div class="bar"><i style="width:0%" data-w="${Math.round(c.votes / max * 100)}"></i></div>
          </div>
          <div class="res-val"><b>${c.votes}</b><span>${c.percent}%</span></div>
        </div>`).join('')}
    </div>
    <div class="res-updated">آخر تحديث مباشر: ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</div>`;

  $('#resBatchChips')?.addEventListener('click', e => {
    const b = e.target.closest('[data-rb]');
    if (!b) return;
    resBatchFilter = b.dataset.rb;
    renderResultsData(lastResultsObj);
  });

  requestAnimationFrame(() => setTimeout(() => {
    $$('.bar i', box).forEach(b => { b.style.width = b.dataset.w + '%'; });
  }, 120));
}

async function loadResults() {
  if (!CFG.results_public) {
    renderResultsData(null);
    return;
  }
  try {
    const { results } = await api('/api/results');
    renderResultsData(results);
  } catch {
    renderResultsData(null);
  }
}

/* ============================================================
   التحقق من إيصال التصويت + QR Code
   ============================================================ */
$('#heroVerifyForm')?.addEventListener('submit', e => {
  e.preventDefault();
  const val = ($('#heroVerifyInput')?.value || '').trim().toUpperCase();
  if (!val) { toast('أدخل كود الإيصال للتحقق', 'err'); return; }
  if ($('#verifyInput')) $('#verifyInput').value = val;
  document.getElementById('verify')?.scrollIntoView({ behavior: 'smooth' });
  $('#verifyForm')?.requestSubmit();
});

async function performReceiptVerification(codeRaw) {
  const code = String(codeRaw || '').trim().toUpperCase();
  const resBox = $('#verifyResult');
  if (!code || !resBox) return;

  resBox.style.display = 'block';
  resBox.innerHTML = '<div style="color:var(--text-muted);font-size:13px;text-align:center;padding:12px 0">جارِ مطابقة التوقيع والسجل الرقمي…</div>';

  try {
    const vData = await api('/api/verify?code=' + encodeURIComponent(code));
    const local = getLocalVoted();
    const isPersonal = local && local.receipt && local.receipt.toUpperCase() === code;
    const printData = {
      receipt: vData.receipt,
      sig: vData.sig || '',
      name: isPersonal ? local.name : vData.voter_masked,
      uid: isPersonal ? local.uid : (vData.uid_masked || (vData.batch + '••••')),
      batch: vData.batch,
      candName: vData.candidate_name,
      reason: vData.reason,
      date: vData.created_at
    };
    const qrSvg = renderQrHtml(vData.receipt, 96);

    resBox.innerHTML = `
      <div class="verify-card-success">
        <div class="verify-card-head">
          <div class="verify-head-title">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="var(--brand)" stroke-width="2.5"><path d="M4 12.5 9.5 18 20 6.5"/></svg>
            <b>${isPersonal ? 'إيصال تصويتك الشخصي المعتمد' : 'إيصال تصويت معتمد ومسجّل بأمانة'}</b>
          </div>
          <span class="verify-badge">${vData.sig_valid !== false ? '✓ HMAC سليم' : 'قيد رسمي'}</span>
        </div>
        <div class="receipt-qr-row" style="margin-bottom:14px">
          ${qrSvg ? `<div class="receipt-qr-box">${qrSvg}</div>` : ''}
          <div class="receipt-pill-box">
            <span class="receipt-label">رمز الإيصال الرسمي</span>
            <span class="receipt-code" style="font-size:18px">${esc(vData.receipt)}</span>
            ${vData.sig ? `<small style="font-family:monospace;color:var(--brand)">HMAC: ${esc(vData.sig)}</small>` : ''}
          </div>
        </div>
        <div class="verify-details">
          <div class="summary-row"><span>المصوّت:</span><strong>${esc(printData.name)} (${esc(vData.batch)})</strong></div>
          <div class="summary-row"><span>المرشح المختار:</span><strong>${esc(vData.candidate_name)}</strong></div>
          <div class="summary-row"><span>مبرر الاختيار:</span><em>«${esc(vData.reason)}»</em></div>
          <div class="summary-row"><span>تاريخ التسجيل:</span><strong>${new Date(vData.created_at).toLocaleString('ar-EG')}</strong></div>
        </div>
        <div class="verify-actions">
          <button type="button" class="btn btn-primary btn-sm" id="verifyPrintBtn">🖨️ طباعة شهادة الإيصال الرسمي (A4)</button>
        </div>
      </div>`;

    $('#verifyPrintBtn')?.addEventListener('click', () => window.printCertifiedBallot(printData));
  } catch (err) {
    resBox.innerHTML = `
      <div class="verify-card-error">
        <div class="verify-error-head">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="var(--danger)" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
          <b>تعذّر التحقق من هذا الإيصال</b>
        </div>
        <p>${esc(err.message || 'لم يتم العثور على صوت مسجّل بهذا الإيصال في السجل الدستوري.')}</p>
      </div>`;
  }
}

$('#verifyForm')?.addEventListener('submit', e => {
  e.preventDefault();
  performReceiptVerification($('#verifyInput')?.value);
});

/* ============================================================
   التواصل ومتابعة البلاغات برقم المرجع (Support Hub)
   ============================================================ */
$$('#contactTabs .seg-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    $$('#contactTabs .seg-tab').forEach(t => t.classList.remove('on'));
    tab.classList.add('on');
    const isTrack = tab.dataset.ctab === 'track';
    if ($('#contactPaneSend')) $('#contactPaneSend').style.display = isTrack ? 'none' : 'block';
    if ($('#contactPaneTrack')) $('#contactPaneTrack').style.display = isTrack ? 'block' : 'none';
  });
});

$('#msgForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, btn = $('#msgBtn');
  const body = {
    name: f.name.value,
    whatsapp: f.whatsapp.value,
    subject: f.subject.value,
    body: f.body.value
  };
  if (body.name.trim().length < 3 || body.body.trim().length < 5) {
    toast('اكتب اسمك ونص الرسالة', 'err'); return;
  }
  btn.disabled = true; btn.textContent = 'جارِ الإرسال لرئاسة الجمعية…';
  try {
    const r = await api('/api/message', { method: 'POST', body });
    const succ = $('#msgSuccessContainer');
    f.style.display = 'none';
    if (succ) {
      succ.style.display = 'block';
      succ.innerHTML = `
        <div class="success">
          <div class="ring"><svg viewBox="0 0 24 24"><path d="M4 12.5 9.5 18 20 6.5"/></svg></div>
          <h3>تم استلام رسالتك بنجاح!</h3>
          <p>وصلت رسالتك مباشرة إلى لوحة تحكم رئاسة الجمعية. احتفظ برقم المرجع لمتابعة الرد:</p>
          <span class="ref">${esc(r.ref)}</span>
          <div style="margin-top:16px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
            <button type="button" class="btn btn-primary btn-sm" id="trackThisMsgBtn">متابعة حالة هذا البلاغ الآن</button>
            <button type="button" class="btn btn-ghost btn-sm" id="sendAnotherMsgBtn">إرسال رسالة أخرى</button>
          </div>
        </div>`;
      $('#trackThisMsgBtn')?.addEventListener('click', () => {
        $('#contactTabs .seg-tab[data-ctab="track"]')?.click();
        if ($('#trackMsgInput')) $('#trackMsgInput').value = r.ref;
        $('#trackMsgForm')?.requestSubmit();
      });
      $('#sendAnotherMsgBtn')?.addEventListener('click', () => {
        succ.style.display = 'none';
        f.reset();
        f.style.display = '';
      });
    }
    toast('تم إرسال رسالتك بنجاح', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false; btn.textContent = 'إرسال لرئاسة الجمعية';
  }
});

$('#trackMsgForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const ref = ($('#trackMsgInput')?.value || '').trim().toUpperCase();
  const resBox = $('#trackMsgResult');
  if (!ref || !resBox) return;

  resBox.style.display = 'block';
  resBox.innerHTML = '<div style="color:var(--text-muted);font-size:13px;padding:10px 0">جارِ البحث عن حالة البلاغ…</div>';
  try {
    const d = await api('/api/message-status?ref=' + encodeURIComponent(ref));
    const statusMap = {
      new: ['قيد المراجعة لدى اللجنة', 'var(--gold)'],
      read: ['تمت القراءة من الرئاسة', '#3B82F6'],
      replied: ['تم الرد الرئاسي ✓', 'var(--brand)']
    };
    const [lbl, col] = statusMap[d.status] || ['قيد المعالجة', 'var(--text-secondary)'];
    resBox.innerHTML = `
      <div class="verify-card-success">
        <div class="verify-card-head">
          <div class="verify-head-title"><b>مرجع البلاغ: ${esc(d.ref)}</b></div>
          <span class="verify-badge" style="color:${col};border-color:${col}">${lbl}</span>
        </div>
        <div class="verify-details">
          <div class="summary-row"><span>المرسل:</span><strong>${esc(d.sender_masked)}</strong></div>
          <div class="summary-row"><span>الموضوع:</span><strong>${esc(d.subject)}</strong></div>
          <div class="summary-row"><span>تاريخ الإرسال:</span><strong>${new Date(d.created_at).toLocaleString('ar-EG')}</strong></div>
        </div>
        ${d.reply
          ? `<div style="background:var(--brand-surface);border:1px solid var(--brand-border);border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.65">
              <strong style="color:var(--brand);display:block;margin-bottom:4px">الرد الرسمي من رئاسة الجمعية:</strong>
              <span>${esc(d.reply)}</span>
              ${d.replied_at ? `<small style="display:block;color:var(--text-muted);margin-top:6px">بتاريخ: ${new Date(d.replied_at).toLocaleString('ar-EG')}</small>` : ''}
            </div>`
          : `<div class="hint" style="margin-top:8px">لم يُسجّل رد مكتوب بعد؛ سيتابع فريق الرئاسة بلاغك في أقرب وقت.</div>`}
      </div>`;
  } catch (err) {
    resBox.innerHTML = `
      <div class="verify-card-error">
        <div class="verify-error-head"><b>لم يُعثر على البلاغ</b></div>
        <p>${esc(err.message || 'تأكد من صحة الرقم المرجعي MSG-XXXX')}</p>
      </div>`;
  }
});

/* ============================================================
   الإقلاع وفحص الروابط العميقة والمزامنة الفورية
   ============================================================ */
async function verifyLocalVoteIfPresent() {
  const priorVoted = getLocalVoted();
  if (priorVoted && priorVoted.receipt) {
    try {
      const r = await fetch('/api/verify?code=' + encodeURIComponent(priorVoted.receipt));
      if (r.ok) {
        renderVotedState(priorVoted);
      } else {
        localStorage.removeItem('csa_voted_user');
        syncVoteGateState();
      }
    } catch {}
  } else {
    localStorage.removeItem('csa_voted_user');
  }
}

async function loadBootstrap() {
  try {
    const b = await api('/api/bootstrap');
    if (b.stats) applyStatsObject(b.stats);
    if (b.config) applyConfigObject(b.config, { skipResultsReload: true });
    if (b.candidates) applyCandidatesObject(b.candidates);
    renderResultsData(b.results || null);
    return b;
  } catch {
    await loadConfig();
    await Promise.all([loadStats(), loadCandidates()]);
  }
}

(function boot() {
  verifyLocalVoteIfPresent();
  loadBootstrap().then(() => {
    const urlVerify = new URLSearchParams(location.search).get('verify');
    if (urlVerify && $('#verifyInput')) {
      $('#verifyInput').value = urlVerify.trim().toUpperCase();
      setTimeout(() => {
        document.getElementById('verify')?.scrollIntoView({ behavior: 'smooth' });
        performReceiptVerification(urlVerify);
      }, 300);
    }
  });
})();

function syncAllLive() {
  verifyLocalVoteIfPresent();
  loadBootstrap();
}

try {
  const bc = new BroadcastChannel('csa_channel');
  bc.onmessage = (e) => {
    if (e.data && e.data.type === 'CONFIG_UPDATED') syncAllLive();
  };
} catch {}

window.addEventListener('storage', (e) => {
  if (e.key === 'csa_cfg_version') syncAllLive();
});

window.addEventListener('focus', syncAllLive);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncAllLive(); });
setInterval(() => { if (!document.hidden) loadBootstrap(); }, 45000);
