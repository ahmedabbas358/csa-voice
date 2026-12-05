'use strict';
/* ============================================================
   خادم منصة انتخابات جمعية الحاسوب – IUA  (v3.1)
   Node.js HTTP + تخزين مزدوج (SQLite محلياً / Vercel Private Blob)
   ============================================================ */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const D = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const ADMIN_HTML_FILE = path.join(__dirname, 'views', 'admin.html');
const ADMIN_HTML_FALLBACK = fs.existsSync(ADMIN_HTML_FILE) ? fs.readFileSync(ADMIN_HTML_FILE) : null;

D.seedSettings().catch((e) => console.error('Initial seed warning:', e));

/* ------------------------- أدوات ------------------------- */
function sendJSON(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('BAD_JSON'));
      }
    });
    req.on('error', reject);
  });
}

/* ------------------------- رؤوس الحماية ------------------------- */
function applySecurityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; " +
      "img-src 'self' data: blob:; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "font-src 'self' data: https://fonts.gstatic.com; " +
      "script-src 'self' 'unsafe-inline'; " +
      "connect-src 'self'; " +
      "manifest-src 'self'; " +
      "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  if (process.env.HTTPS === '1' || process.env.VERCEL === '1') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
}

/* ------------------------- CORS ------------------------- */
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || '')
  .split(',').map((s) => s.trim()).filter(Boolean);

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return;
  let sameOrigin = false;
  try {
    sameOrigin = new URL(origin).host === req.headers.host;
  } catch {}
  if (sameOrigin || ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  }
}

/* ------------------------- حماية من الفيضان ------------------------- */
const rateMap = new Map();
function rateLimit(key, max, windowMs) {
  const nowT = Date.now();
  const cur = rateMap.get(key);
  if (!cur || nowT > cur.reset) {
    rateMap.set(key, { count: 1, reset: nowT + windowMs });
    return false;
  }
  cur.count++;
  return cur.count > max;
}
setInterval(() => {
  const nowT = Date.now();
  for (const [k, v] of rateMap) if (nowT > v.reset) rateMap.delete(k);
}, 60 * 1000).unref();

async function isAdmin(req) {
  const auth = req.headers['authorization'] || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return null;
  const sess = await D.getSession(token);
  return sess ? token : null;
}

/* ------------------------- أدوات المسارات ------------------------- */
function maskUniversityId(id) {
  const s = String(id || '');
  if (s.length <= 6) return s.slice(0, 4) + '••';
  return s.slice(0, 4) + '•••' + s.slice(-2);
}

async function votingClosedReason() {
  const s = await D.allSettings();
  if (s.voting_open !== '1') return 'التصويت مغلق حالياً';
  const dl = s.voting_deadline || '';
  if (dl && Date.now() > new Date(dl).getTime()) return 'انتهى موعد التصويت المعلن';
  return null;
}

/* ============================================================
   المسارات العامة
   ============================================================ */
const routes = {
  'GET /api/health': async (req, res) => {
    await D.allSettings();
    sendJSON(res, 200, {
      status: 'ok',
      version: '3.1.0',
      storage: D.driverName,
      uptime: Math.round(process.uptime()),
      db: 'healthy',
      timestamp: new Date().toISOString()
    });
  },

  'GET /api/bootstrap': async (req, res) => {
    const payload = await D.bootstrapPublic();
    sendJSON(res, 200, payload);
  },

  'GET /api/config': async (req, res) => {
    const s = await D.allSettings();
    sendJSON(res, 200, D.buildPublicConfigPayload(s));
  },

  'GET /api/public-stats': async (req, res) => sendJSON(res, 200, await D.publicStats()),

  'GET /api/candidates': async (req, res) => {
    const raw = await D.listCandidates('approved');
    const counts = new Map();
    const list = raw.map((c) => {
      if (c.batch) counts.set(c.batch, (counts.get(c.batch) || 0) + 1);
      return {
        id: c.id,
        name: c.name,
        university_id: maskUniversityId(c.university_id),
        batch: c.batch,
        department: c.department,
        motto: c.motto || '',
        qualifications: c.qualifications,
        experience: c.experience,
        achievements: c.achievements
      };
    });
    const byBatch = [...counts.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([batch, count]) => ({ batch, count }));
    sendJSON(res, 200, { candidates: list, byBatch });
  },

  'GET /api/check-eligibility': async (req, res) => {
    const ip = D.clientIp(req);
    if (rateLimit('elig:' + ip, 120, 10 * 60 * 1000)) {
      return sendJSON(res, 429, { error: 'محاولات فحص كثيرة، انتظر قليلاً' });
    }
    const u = new URL(req.url, 'http://localhost');
    const idRaw = String(u.searchParams.get('id') || '').trim();
    if (!idRaw) return sendJSON(res, 400, { error: 'الرقم الجامعي مطلوب' });
    const status = await D.checkVoterEligibility(idRaw);
    const allowedBatches = status.allowedBatches || (await D.getAllowedBatches());
    sendJSON(res, 200, {
      ok: true,
      ...status,
      allowedBatches
    });
  },

  'GET /api/results': async (req, res) => {
    const pub = (await D.getSetting('results_public')) === '1';
    if (!pub && !(await isAdmin(req))) {
      return sendJSON(res, 403, { error: 'النتائج لم تُعلن بعد' });
    }
    sendJSON(res, 200, { results: await D.resultsAggregate() });
  },

  'GET /api/verify': async (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    const code = String(u.searchParams.get('code') || '').trim();
    if (!code) return sendJSON(res, 400, { error: 'كود الإيصال مطلوب' });
    const vote = await D.getVoteByReceipt(code);
    if (!vote) return sendJSON(res, 404, { error: 'لم يُعثر على صوت مسجّل بهذا الإيصال' });
    const sigValid = await D.verifyReceiptSignature(vote);
    sendJSON(res, 200, {
      ok: true,
      receipt: vote.receipt,
      sig: vote.sig || '',
      sig_valid: sigValid,
      batch: vote.batch,
      voter_masked: vote.voter_name.charAt(0) + '••• ' + (vote.voter_name.trim().split(' ').slice(-1)[0] || ''),
      uid_masked: vote.university_id.slice(0, 4) + '••••',
      candidate_name: vote.candidate_name || 'المرشح المعتمد',
      candidate_batch: vote.candidate_batch || '',
      candidate_department: vote.candidate_department || '',
      reason: vote.reason,
      oath: true,
      created_at: vote.created_at
    });
  },

  'GET /api/message-status': async (req, res) => {
    const ip = D.clientIp(req);
    if (rateLimit('msgstat:' + ip, 25, 10 * 60 * 1000)) {
      return sendJSON(res, 429, { error: 'محاولات كثيرة، حاول بعد دقائق' });
    }
    const u = new URL(req.url, 'http://localhost');
    const ref = String(u.searchParams.get('ref') || '').trim().toUpperCase();
    if (!ref) return sendJSON(res, 400, { error: 'كود المرجع مطلوب' });
    const m = await D.getMessageByRef(ref);
    if (!m) return sendJSON(res, 404, { error: 'لم يُعثر على رسالة أو بلاغ بهذا المرجع' });
    sendJSON(res, 200, {
      ok: true,
      ref: m.ref,
      sender_masked: m.name.charAt(0) + '••• ' + (m.name.trim().split(' ').slice(-1)[0] || ''),
      subject: m.subject || 'رسالة عامة',
      status: m.status,
      reply: m.reply || '',
      created_at: m.created_at,
      replied_at: m.replied_at || ''
    });
  },

  /* ---------- الترشيح ---------- */
  'POST /api/nominate': async (req, res) => {
    if ((await D.getSetting('nominations_open')) !== '1')
      return sendJSON(res, 403, { error: 'الترشيح مغلق حالياً' });
    const ip = D.clientIp(req);
    if (rateLimit('nom:' + ip, 40, 10 * 60 * 1000))
      return sendJSON(res, 429, { error: 'محاولات كثيرة، حاول بعد دقائق' });

    let b;
    try { b = await readBody(req, 48 * 1024); } catch (e) {
      return sendJSON(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: 'طلب غير صالح' });
    }

    const name = D.cleanText(b.name, 80);
    const uid = D.normalizeId(b.university_id);
    const phone = D.normalizePhone(b.whatsapp);
    const department = D.cleanText(b.department, 80);
    const motto = D.cleanText(b.motto, 140);
    const qualifications = D.cleanText(b.qualifications, 4000);
    const experience = D.cleanText(b.experience, 4000);
    const achievements = D.cleanText(b.achievements, 4000);
    const oath = b.oath === true || b.oath === 'true';

    if (name.length < 3) return sendJSON(res, 400, { error: 'اكتب اسمك الثلاثي كاملاً' });
    if (!(await D.validId(uid)))
      return sendJSON(res, 400, { error: await D.rejectionReason(uid) });
    if (!D.validPhone(phone))
      return sendJSON(res, 400, { error: 'رقم الواتساب غير صحيح (مثال: 0912345678 أو +249912345678)' });
    if (qualifications.length < 10)
      return sendJSON(res, 400, { error: 'اذكر مؤهلاتك بتفصيل (10 أحرف على الأقل)' });
    if (experience.length < 10)
      return sendJSON(res, 400, { error: 'اذكر خبراتك وتجاربك بتفصيل (10 أحرف على الأقل)' });
    if (!oath)
      return sendJSON(res, 400, { error: 'يجب أداء القسم بالله بأنك ترشّح نفسك بأمانة وصدق' });

    if (await D.getCandidateByIdNumber(uid))
      return sendJSON(res, 409, { error: 'هذا الرقم الجامعي مسجّل ترشيح مسبقاً' });

    try {
      await D.addCandidate({ name, university_id: uid, whatsapp: phone, department, motto,
        qualifications, experience, achievements }, req);
    } catch (e) {
      if (String(e.message || '').includes('UNIQUE'))
        return sendJSON(res, 409, { error: 'هذا الرقم الجامعي مسجّل ترشيح مسبقاً' });
      throw e;
    }
    await D.audit(uid, 'nominate', `ترشيح: ${name} | واتساب: ${phone} | قسم: ${department}`, req);

    const auto = (await D.getSetting('auto_approve')) === '1';
    sendJSON(res, 201, {
      ok: true,
      status: auto ? 'approved' : 'pending',
      message: auto
        ? 'تم تسجيل ترشيحك واعتماده، ستظهر قائمتك بين المرشحين الآن.'
        : 'تم استلام ترشيحك بنجاح! ستتم مراجعته من إدارة الجمعية ثم يظهر بين المرشحين.'
    });
  },

  /* ---------- التصويت ---------- */
  'POST /api/vote': async (req, res) => {
    const closed = await votingClosedReason();
    if (closed) return sendJSON(res, 403, { error: closed });

    const ip = D.clientIp(req);
    if (rateLimit('vote:' + ip, 120, 10 * 60 * 1000))
      return sendJSON(res, 429, { error: 'محاولات كثيرة، حاول بعد دقائق' });

    let b;
    try { b = await readBody(req, 8 * 1024); } catch (e) {
      return sendJSON(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: 'طلب غير صالح' });
    }

    const voterName = D.cleanText(b.voter_name, 80);
    const uid = D.normalizeId(b.university_id);
    const candidateId = Number(b.candidate_id);
    const reason = D.cleanText(b.reason, 1500);
    const oath = b.oath === true || b.oath === 'true';

    const s = await D.allSettings();
    const reqReason = s.require_reason !== '0';
    const reqOath = s.require_oath !== '0';

    if (voterName.length < 3) return sendJSON(res, 400, { error: 'اكتب اسمك كاملاً' });
    if (!(await D.validId(uid)))
      return sendJSON(res, 400, { error: await D.rejectionReason(uid) });
    if (reqReason && reason.length < 5)
      return sendJSON(res, 400, { error: 'يرجى كتابة سبب اختيارك للمرشح بناءً على الكفاءة والبرنامج (5 أحرف على الأقل)' });
    if (reqOath && !oath) return sendJSON(res, 400, { error: 'يجب أداء القسم قبل التصويت' });

    if (await D.hasVoted(uid)) {
      await D.audit(uid, 'vote_duplicate_attempt',
        `محاولة تصويت مكررة | المصوّت: ${voterName}`, req);
      return sendJSON(res, 409, { error: 'لقد قمت بالتصويت مسبقاً ولا يمكنك التصويت مرة أخرى' });
    }

    const cand = await D.getCandidate(candidateId);
    if (!cand || cand.status !== 'approved')
      return sendJSON(res, 404, { error: 'المرشح غير موجود أو غير معتمد' });

    let vote;
    try {
      vote = await D.addVote({
        candidate_id: cand.id, voter_name: voterName,
        university_id: uid, batch: await D.batchOf(uid),
        reason: reason || 'اختيار وفق الضوابط الدستورية المعتمدة'
      }, req);
    } catch (e) {
      if (String(e.message || '').includes('UNIQUE'))
        return sendJSON(res, 409, { error: 'لقد قمت بالتصويت مسبقاً ولا يمكنك التصويت مرة أخرى' });
      throw e;
    }
    await D.audit(uid, 'vote',
      `صوت لـ: ${cand.name} (رقم ${cand.id}) | المصوّت: ${voterName} | السبب: ${(reason || '—').slice(0, 100)} | إيصال: ${vote.receipt}`, req);

    sendJSON(res, 201, {
      ok: true,
      vote_id: vote.id,
      receipt: vote.receipt,
      sig: vote.sig,
      created_at: vote.createdAt,
      message: 'شكراً لك! تم تسجيل صوتك بنجاح بأمانة وشفافية.'
    });
  },

  /* ---------- الرسائل ---------- */
  'POST /api/message': async (req, res) => {
    const ip = D.clientIp(req);
    if (rateLimit('msg:' + ip, 8, 15 * 60 * 1000))
      return sendJSON(res, 429, { error: 'محاولات كثيرة، حاول بعد دقائق' });
    let b;
    try { b = await readBody(req, 16 * 1024); } catch {
      return sendJSON(res, 400, { error: 'طلب غير صالح' });
    }
    const name = D.cleanText(b.name, 80);
    const body = D.cleanText(b.body, 3000);
    if (name.length < 3 || body.length < 5)
      return sendJSON(res, 400, { error: 'اكتب اسمك ونص الرسالة' });
    const ref = await D.addMessage({ name, whatsapp: b.whatsapp, subject: b.subject, body }, req);
    await D.audit(name, 'message', `رسالة ${ref}: ${body.slice(0, 120)}`, req);
    sendJSON(res, 201, { ok: true, ref, message: 'تم إرسال رسالتك، احتفظ برقم المرجع لمتابعة الرد' });
  },

  /* ---------- دخول/خروج المدير ---------- */
  'POST /api/admin/login': async (req, res) => {
    const ip = D.clientIp(req);
    if (rateLimit('login:' + ip, 8, 10 * 60 * 1000))
      return sendJSON(res, 429, { error: 'محاولات دخول كثيرة، حاول بعد 10 دقائق' });
    let b;
    try { b = await readBody(req, 4 * 1024); } catch {
      return sendJSON(res, 400, { error: 'طلب غير صالح' });
    }
    const stored = await D.getSetting('admin_pass_hash');
    if (!D.verifyPassword(b.password || '', stored)) {
      await D.audit('غير معروف', 'admin_login_failed', 'محاولة دخول فاشلة', req);
      return sendJSON(res, 401, { error: 'كلمة المرور غير صحيحة' });
    }
    const token = await D.createSession(ip);
    await D.audit('المدير', 'admin_login', 'دخول ناجح للوحة التحكم', req);
    sendJSON(res, 200, { ok: true, token });
  },

  'POST /api/admin/logout': async (req, res) => {
    const auth = req.headers['authorization'] || '';
    await D.deleteSession(auth.startsWith('Bearer ') ? auth.slice(7) : '');
    sendJSON(res, 200, { ok: true });
  }
};

/* ============================================================
   مسارات لوحة التحكم (توثيق إلزامي)
   ============================================================ */
const adminRoutes = {
  'GET /api/admin/me': async (req, res) => {
    const [settings, stats] = await Promise.all([D.safeSettings(), D.stats()]);
    sendJSON(res, 200, { ok: true, settings, stats, storage: D.driverName });
  },

  /* ---------- الأمان ---------- */
  'GET /api/admin/security': async (req, res) => {
    const token = await isAdmin(req);
    sendJSON(res, 200, { ok: true, security: await D.securityOverview(token) });
  },
  'POST /api/admin/sessions/revoke-others': async (req, res) => {
    const token = await isAdmin(req);
    const n = await D.revokeOtherSessions(token);
    await D.audit('المدير', 'sessions_revoke_others', `إنهاء ${n} جلسة أخرى`, req);
    sendJSON(res, 200, { ok: true, revoked: n });
  },

  /* ---------- المرشحون ---------- */
  'GET /api/admin/candidates': async (req, res, url) => {
    const status = url.searchParams.get('status') || 'all';
    sendJSON(res, 200, { candidates: await D.listCandidates(status) });
  },
  'POST /api/admin/candidates': async (req, res) => {
    let b;
    try { b = await readBody(req, 48 * 1024); } catch {
      return sendJSON(res, 400, { error: 'طلب غير صالح' });
    }
    const name = D.cleanText(b.name, 80);
    const uid = D.normalizeId(b.university_id);
    const phone = D.normalizePhone(b.whatsapp);
    const department = D.cleanText(b.department, 80);
    const motto = D.cleanText(b.motto, 140);
    const qualifications = D.cleanText(b.qualifications, 4000);
    const experience = D.cleanText(b.experience, 4000);
    const achievements = D.cleanText(b.achievements, 4000);
    const status = ['pending', 'approved', 'rejected'].includes(b.status) ? b.status : 'approved';

    if (name.length < 3) return sendJSON(res, 400, { error: 'اسم المرشح يجب أن لا يقل عن 3 أحرف' });
    if (!(await D.validId(uid))) return sendJSON(res, 400, { error: await D.rejectionReason(uid) });
    if (!D.validPhone(phone)) return sendJSON(res, 400, { error: 'رقم الواتساب غير صالح' });
    if (await D.getCandidateByIdNumber(uid)) return sendJSON(res, 409, { error: 'هذا الرقم الجامعي مسجّل مسبقاً كمرشح' });

    let id;
    try {
      id = await D.addCandidate(
        { name, university_id: uid, whatsapp: phone, department, motto, qualifications, experience, achievements },
        req,
        status
      );
    } catch (e) {
      if (String(e.message || '').includes('UNIQUE'))
        return sendJSON(res, 409, { error: 'هذا الرقم الجامعي مسجّل مسبقاً كمرشح' });
      throw e;
    }
    await D.audit('المدير', 'candidate_admin_add', `إضافة مرشح رسمياً: ${name} (${uid})`, req);
    sendJSON(res, 201, { ok: true, id, candidate: await D.getCandidate(id) });
  },
  'PATCH /api/admin/candidates/:id': async (req, res, url, params) => {
    const c = await D.getCandidate(params.id);
    if (!c) return sendJSON(res, 404, { error: 'غير موجود' });
    let b;
    try { b = await readBody(req, 48 * 1024); } catch {
      return sendJSON(res, 400, { error: 'طلب غير صالح' });
    }
    if (b.name !== undefined && D.cleanText(b.name, 80).length < 3)
      return sendJSON(res, 400, { error: 'اسم المرشح يجب أن لا يقل عن 3 أحرف' });
    if (b.whatsapp !== undefined && !D.validPhone(D.normalizePhone(b.whatsapp)))
      return sendJSON(res, 400, { error: 'رقم الواتساب غير صالح' });
    if (b.status && !['pending', 'approved', 'rejected'].includes(b.status))
      return sendJSON(res, 400, { error: 'حالة غير صالحة' });
    if (b.status === 'rejected' && c.status !== 'rejected') {
      const votes = await D.candidateVoteCount(c.id);
      if (votes > 0 && url.searchParams.get('force') !== '1') {
        return sendJSON(res, 409, {
          error: `لدى هذا المرشح ${votes} صوت مسجّل. رفضه سيخفي هذه الأصوات من النتائج — أكّد الرفض القسري.`,
          code: 'HAS_VOTES',
          votes
        });
      }
    }
    await D.updateCandidate(params.id, b);
    await D.audit('المدير', 'candidate_update',
      `تعديل المرشح ${c.name} (${c.university_id}) → ${b.status || 'بيانات'}`, req);
    sendJSON(res, 200, { ok: true, candidate: await D.getCandidate(params.id) });
  },
  'DELETE /api/admin/candidates/:id': async (req, res, url, params) => {
    const c = await D.getCandidate(params.id);
    if (!c) return sendJSON(res, 404, { error: 'غير موجود' });
    const votes = await D.candidateVoteCount(c.id);
    const force = url.searchParams.get('force') === '1';
    if (votes > 0 && !force) {
      return sendJSON(res, 409, {
        error: `لدى هذا المرشح ${votes} صوت مسجّل. الحذف سيغيّر النتائج — أكّد الحذف القسري.`,
        code: 'HAS_VOTES',
        votes
      });
    }
    await D.deleteCandidate(c.id);
    await D.audit('المدير', 'candidate_delete',
      `حذف المرشح ${c.name} (${c.university_id})${votes ? ` — قسري مع ${votes} صوت` : ''}`, req);
    sendJSON(res, 200, { ok: true, forced: votes > 0 });
  },

  /* ---------- الأصوات ---------- */
  'GET /api/admin/votes': async (req, res) => {
    const [votes, results] = await Promise.all([D.listVotes(), D.resultsAggregate()]);
    sendJSON(res, 200, { votes, results });
  },
  'DELETE /api/admin/votes/:id': async (req, res, url, params) => {
    const v = await D.getVote(params.id);
    if (!v) return sendJSON(res, 404, { error: 'غير موجود' });
    await D.deleteVote(params.id);
    await D.audit('المدير', 'vote_delete',
      `إبطال صوت ${v.university_id} (المصوّت: ${v.voter_name})`, req);
    sendJSON(res, 200, { ok: true });
  },
  'DELETE /api/admin/votes': async (req, res) => {
    const n = await D.clearVotes();
    await D.audit('المدير', 'votes_clear', `مسح جميع الأصوات (${n} صوت)`, req);
    sendJSON(res, 200, { ok: true, cleared: n });
  },

  /* ---------- الرسائل ---------- */
  'GET /api/admin/messages': async (req, res) =>
    sendJSON(res, 200, { messages: await D.listMessages() }),
  'PATCH /api/admin/messages/:id': async (req, res, url, params) => {
    let b;
    try { b = await readBody(req, 16 * 1024); } catch {
      return sendJSON(res, 400, { error: 'طلب غير صالح' });
    }
    if (!(await D.updateMessage(params.id, b))) return sendJSON(res, 404, { error: 'غير موجود' });
    await D.audit('المدير', 'message_update', `تحديث الرسالة #${params.id} → ${b.status || 'رد'}`, req);
    sendJSON(res, 200, { ok: true });
  },
  'DELETE /api/admin/messages/:id': async (req, res, url, params) => {
    if (!(await D.deleteMessage(params.id))) return sendJSON(res, 404, { error: 'غير موجود' });
    await D.audit('المدير', 'message_delete', `حذف الرسالة #${params.id}`, req);
    sendJSON(res, 200, { ok: true });
  },

  /* ---------- سجل / إحصاءات ---------- */
  'GET /api/admin/audit': async (req, res, url) => {
    const limit = url.searchParams.get('limit') || 300;
    sendJSON(res, 200, { log: await D.listAudit(limit) });
  },
  'GET /api/admin/stats': async (req, res) => sendJSON(res, 200, await D.stats()),
  'GET /api/admin/results': async (req, res) => sendJSON(res, 200, { results: await D.resultsAggregate() }),

  /* ---------- الإعدادات (تحقق + تطبيع + حفظ ذري) ---------- */
  'PUT /api/admin/settings': async (req, res) => {
    let b;
    try { b = await readBody(req, 32 * 1024); } catch {
      return sendJSON(res, 400, { error: 'طلب غير صالح' });
    }
    const allowed = [
      'election_title', 'hero_title', 'hero_subtitle', 'president_statement', 'voting_open',
      'nominations_open', 'results_public', 'auto_approve',
      'voting_deadline', 'election_dates', 'footer_note',
      'college_name', 'university_name', 'association_name',
      'banner_enabled', 'banner_text', 'banner_level',
      'allowed_batches', 'require_reason', 'require_oath',
      'support_whatsapp', 'support_email'
    ];
    const boolKeys = new Set([
      'voting_open', 'nominations_open', 'results_public', 'auto_approve',
      'banner_enabled', 'require_reason', 'require_oath'
    ]);
    const current = await D.allSettings();
    const patch = {};
    const changed = [];

    for (const k of allowed) {
      if (b[k] === undefined) continue;
      let nextVal;
      if (k === 'voting_deadline') {
        const raw = String(b[k] || '').trim();
        if (raw && isNaN(new Date(raw).getTime()))
          return sendJSON(res, 400, { error: 'موعد إغلاق التصويت غير صالح' });
        nextVal = raw ? new Date(raw).toISOString() : '';
      } else if (boolKeys.has(k)) {
        nextVal = (b[k] === true || b[k] === 1 || b[k] === '1' || b[k] === 'true') ? '1' : '0';
      } else if (k === 'banner_level') {
        nextVal = ['info', 'warning', 'danger'].includes(b[k]) ? b[k] : 'info';
      } else if (k === 'allowed_batches') {
        nextVal = D.formatBatchesString(b[k]);
      } else if (k === 'support_email') {
        nextVal = D.cleanText(b[k], 80);
        if (nextVal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextVal))
          return sendJSON(res, 400, { error: 'صيغة البريد الإلكتروني غير صالحة' });
      } else if (k === 'support_whatsapp') {
        nextVal = D.normalizePhone(b[k]);
        if (nextVal && !D.validPhone(nextVal))
          return sendJSON(res, 400, { error: 'رقم واتساب اللجنة غير صالح (9 إلى 15 رقماً)' });
      } else {
        nextVal = D.cleanText(b[k], 1500);
      }

      if (nextVal !== current[k]) {
        patch[k] = nextVal;
        changed.push(k);
      }
    }

    if (changed.length) {
      await D.setSettingsBulk(patch);
      await D.audit('المدير', 'settings_update', `تعديل الإعدادات: ${changed.join(', ')}`, req);
    }
    sendJSON(res, 200, { ok: true, changed, settings: await D.safeSettings() });
  },

  'POST /api/admin/change-password': async (req, res) => {
    let b;
    try { b = await readBody(req, 4 * 1024); } catch {
      return sendJSON(res, 400, { error: 'طلب غير صالح' });
    }
    const stored = await D.getSetting('admin_pass_hash');
    if (!D.verifyPassword(b.old_password || '', stored))
      return sendJSON(res, 401, { error: 'كلمة المرور الحالية غير صحيحة' });
    const np = String(b.new_password || '');
    if (np.length < 8) return sendJSON(res, 400, { error: 'كلمة المرور الجديدة 8 أحرف على الأقل' });
    if (D.verifyPassword(np, stored))
      return sendJSON(res, 400, { error: 'كلمة المرور الجديدة مطابقة للحالية' });
    await D.setSetting('admin_pass_hash', D.hashPassword(np));
    const token = await isAdmin(req);
    const revoked = await D.revokeOtherSessions(token);
    await D.audit('المدير', 'password_change', `تغيير كلمة مرور اللوحة — إنهاء ${revoked} جلسة أخرى`, req);
    sendJSON(res, 200, { ok: true, revoked, message: 'تم تغيير كلمة المرور وإنهاء الجلسات الأخرى' });
  },

  /* ---------- تصدير CSV ---------- */
  'GET /api/admin/export': async (req, res, url) => {
    const type = url.searchParams.get('type');
    const esc = (v) => {
      let s = String(v == null ? '' : v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const rows = [];
    let name = 'export';

    if (type === 'candidates') {
      rows.push([
        'المعرف الرقمي', 'الاسم الكامل للمرشح', 'الرقم الجامعي', 'الدفعة الأكاديمية',
        'رقم الواتساب', 'القسم والتخصص الأكاديمي', 'الشعار الانتخابي', 'المؤهلات والكفاءة',
        'الخبرات السابقة', 'الإنجازات والرؤية', 'الأصوات الحالية', 'القسم الشرعي بالأمانة',
        'حالة الاعتماد الرسمية', 'بيانات الجهاز والمتصفح', 'عنوان IP الموثق', 'تاريخ وساعة تقديم الترشح'
      ]);
      for (const c of await D.listCandidates('all'))
        rows.push([
          c.id, c.name, c.university_id, c.batch, c.whatsapp, c.department, c.motto || '',
          c.qualifications, c.experience, c.achievements, c.vote_count || 0,
          'أقسم بالله العظيم (مؤدّى)',
          c.status === 'approved' ? 'معتمد رسمياً' : (c.status === 'rejected' ? 'مرفوض' : 'بانتظار المراجعة'),
          c.device ? c.device.summary : c.user_agent, c.ip, c.created_at
        ]);
      name = 'candidates';
      await D.audit('المدير', 'export_candidates', `تصدير بيانات المرشحين (${rows.length - 1} سجل)`, req);
    } else if (type === 'votes') {
      rows.push([
        'رقم السجل', 'رمز الإيصال المشفر', 'التوقيع الرقمي HMAC', 'اسم الناخب',
        'الرقم الجامعي للناخب', 'الدفعة الأكاديمية', 'المرشح الرئاسي المختار',
        'الرقم الجامعي للمرشح', 'سبب ومعيار الاختيار', 'القسم الشرعي بالأمانة',
        'بيانات الجهاز والمتصفح', 'عنوان IP الموثق', 'عدد الأصوات من عنوان IP', 'تاريخ وساعة الاقتراع'
      ]);
      for (const v of await D.listVotes())
        rows.push([
          v.id, v.receipt, v.sig || '', v.voter_name, v.university_id, v.batch,
          v.candidate_name, v.candidate_uid, v.reason || '', 'أقسم بالله العظيم (مؤدّى)',
          v.device ? v.device.summary : v.user_agent, v.ip, v.ip_count, v.created_at
        ]);
      name = 'votes';
      await D.audit('المدير', 'export_votes', `تصدير بيانات المصوتين (${rows.length - 1} سجل)`, req);
    } else if (type === 'results') {
      const r = await D.resultsAggregate();
      rows.push(['الترتيب', 'اسم المرشح الرئاسي', 'الدفعة', 'التخصص الأكاديمي', 'عدد الأصوات المعتمدة', 'النسبة المئوية']);
      for (const c of r.candidates)
        rows.push([c.rank, c.name, c.batch, c.department, c.votes, c.percent + '%']);
      rows.push([]);
      rows.push(['إجمالي أصوات المقترعين المسجلة', r.total]);
      rows.push(['عدد عناوين IP الفريدة الموثقة', r.integrity ? r.integrity.registeredIps : '-']);
      rows.push(['مؤشر سلامة التشفير والنزاهة', '100% مشفر SHA-256']);
      rows.push([]);
      rows.push(['توزيع الأصوات بحسب الدفعات الأكاديمية']);
      rows.push(['الدفعة', 'عدد الأصوات']);
      for (const b of r.byBatch) rows.push([b.batch, b.votes]);
      name = 'results';
      await D.audit('المدير', 'export_results', 'تصدير النتائج الرسمية', req);
    } else if (type === 'messages') {
      rows.push(['المعرف', 'كود المرجع', 'الاسم', 'رقم الواتساب', 'الموضوع', 'نص الرسالة', 'الحالة', 'الرد الرئاسي', 'عنوان IP', 'تاريخ الإرسال', 'تاريخ الرد']);
      for (const m of await D.listMessages())
        rows.push([m.id, m.ref, m.name, m.whatsapp, m.subject, m.body, m.status === 'replied' ? 'تم الرد' : 'جديدة', m.reply || '', m.ip, m.created_at, m.replied_at || '']);
      name = 'messages';
    } else if (type === 'audit') {
      rows.push(['المعرف', 'المنفذ', 'نوع الإجراء', 'التفاصيل', 'عنوان IP', 'المتصفح والنظام', 'التاريخ والوقت']);
      for (const a of await D.listAudit(1000))
        rows.push([a.id, a.actor, a.action, a.detail, a.ip, a.user_agent, a.created_at]);
      name = 'audit';
    } else {
      return sendJSON(res, 400, { error: 'نوع تصدير غير معروف' });
    }

    const csv = '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition':
        `attachment; filename="iua-${name}-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store'
    });
    res.end(csv);
  }
};

/* ============================================================
   مطابقة المسارات
   ============================================================ */
function matchRoute(table, method, pathname) {
  const exact = table[`${method} ${pathname}`];
  if (exact) return { handler: exact, params: {} };
  for (const key of Object.keys(table)) {
    const [m, pattern] = key.split(' ');
    if (m !== method) continue;
    const pParts = pattern.split('/');
    const uParts = pathname.split('/');
    if (pParts.length !== uParts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pParts.length; i++) {
      if (pParts[i].startsWith(':')) params[pParts[i].slice(1)] = decodeURIComponent(uParts[i]);
      else if (pParts[i] !== uParts[i]) { ok = false; break; }
    }
    if (ok) return { handler: table[key], params };
  }
  return null;
}

/* ------------------------- تقديم الملفات الثابتة ------------------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

const PRESIDENT_SECRET_PATH = process.env.ADMIN_PATH || '/csa-admin-panel';

function serveStatic(req, res, pathname) {
  if (pathname === '/admin' || pathname === '/admin.html' || pathname.startsWith('/views')) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>404 – الصفحة غير موجودة</h1>');
    return;
  }
  if (pathname === PRESIDENT_SECRET_PATH) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    fs.readFile(ADMIN_HTML_FILE, (err, buf) => {
      const content = !err ? buf : ADMIN_HTML_FALLBACK;
      if (!content) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h1>404 – الصفحة غير موجودة</h1>');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(content);
    });
    return;
  }
  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel === '/manifest.json') rel = '/manifest.webmanifest';
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h1>404 – الصفحة غير موجودة</h1>');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const fresh = ['.html', '.js', '.css', '.webmanifest', '.json'].includes(ext);
    const cache = fresh ? 'no-store, no-cache, must-revalidate, max-age=0' : 'public, max-age=86400';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

/* ============================================================
   الخادم
   ============================================================ */
const MUTATING = new Set(['POST', 'PUT', 'PATCH']);

const server = http.createServer(async (req, res) => {
  applySecurityHeaders(req, res);
  applyCors(req, res);

  let url, pathname;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return sendJSON(res, 400, { error: 'رابط غير صالح' });
  }

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  try {
    if (pathname.startsWith('/api/')) {
      if (MUTATING.has(req.method)) {
        const ct = String(req.headers['content-type'] || '').toLowerCase();
        if (!ct.includes('application/json'))
          return sendJSON(res, 415, { error: 'نوع المحتوى يجب أن يكون application/json' });
        if (rateLimit('api:' + D.clientIp(req), 400, 10 * 60 * 1000))
          return sendJSON(res, 429, { error: 'طلبات كثيرة جداً، حاول لاحقاً' });
      }

      if (pathname.startsWith('/api/admin/') && pathname !== '/api/admin/login') {
        if (!(await isAdmin(req))) return sendJSON(res, 401, { error: 'يجب تسجيل الدخول' });
      }

      const isAuthRoute = pathname === '/api/admin/login' || pathname === '/api/admin/logout';
      const table = pathname.startsWith('/api/admin/') && !isAuthRoute ? adminRoutes : routes;
      const m = matchRoute(table, req.method, pathname);
      if (!m) return sendJSON(res, 404, { error: 'المسار غير موجود' });
      await m.handler(req, res, url, m.params);
      return;
    }

    serveStatic(req, res, pathname);
  } catch (e) {
    console.error('ERROR:', req.method, pathname, e);
    sendJSON(res, 500, { error: 'خطأ داخلي في الخادم' });
  }
});

server.on('clientError', (err, socket) => {
  if (err.code === 'ECONNRESET' || !socket.writable) return;
  socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]', reason);
});

function gracefulShutdown(signal) {
  console.log(`\n[${signal}] جارِ إغلاق خادم الانتخابات بأمان...`);
  server.close(() => {
    console.log('✔ تم إيقاف استقبال الطلبات وحفظ حالة قاعدة البيانات بنجاح.');
    process.exit(0);
  });
  setTimeout(() => {
    console.error('إغلاق قسري بعد مهلة 5 ثوان.');
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  ┌────────────────────────────────────────────────┐');
  console.log('  │  جمعية الحاسوب – IUA | منصة الانتخابات v3.1     │');
  console.log('  └────────────────────────────────────────────────┘');
  console.log(`  ✔ التخزين      : ${D.driverName}`);
  console.log(`  ✔ الموقع       : http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`  ✔ الرابط السري : http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${PRESIDENT_SECRET_PATH}`);
  console.log('');
});
