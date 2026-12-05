'use strict';
/* ============================================================
   قاعدة بيانات انتخابات جمعية الحاسوب - IUA  (v3.1 — Dual Engine)
   - محلياً / Docker: node:sqlite المدمج السريع
   - على Vercel Serverless: Vercel Private Blob مع تزامن ذري (CAS + ETag)
   ============================================================ */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const USE_BLOB = Boolean(
  process.env.BLOB_READ_WRITE_TOKEN ||
  (process.env.VERCEL_OIDC_TOKEN && process.env.BLOB_STORE_ID)
);

const DEFAULT_SETTINGS = {
  election_title: 'انتخابات رئيس جمعية الحاسوب – جامعة إفريقيا العالمية',
  hero_title: 'انتخاب رئيس جمعية الحاسوب',
  hero_subtitle:
    'المنصة الرسمية المعتمدة للاقتراع الرئاسي بكلية دراسات الحاسوب (IUA). نظام إلكتروني مشفّر يعتمد معايير الكفاءة والاستحقاق والقسم الشرعي.',
  president_statement:
    'صُمم هذا النظام لاختيار الرئيس القادم لجمعية الحاسوب بتجرد كامل وفق معايير الكفاءة والبرنامج القيادي؛ فالتصويت أمانة ومسؤولية مقيدة بقسم مغلّظ أمام الله، لا مجال فيها لمجاملة أو صداقة.',
  voting_open: '1',
  nominations_open: '1',
  results_public: '0',
  auto_approve: '0',
  voting_deadline: '',
  election_dates: 'الدورة الانتخابية الرسمية مفتوحة',
  footer_note: 'جمعية الحاسوب – كلية دراسات الحاسوب، جامعة إفريقيا العالمية (IUA)',
  college_name: 'كلية دراسات الحاسوب',
  university_name: 'جامعة إفريقيا العالمية',
  association_name: 'جمعية الحاسوب',
  banner_enabled: '0',
  banner_text: 'الدورة الانتخابية مفتوحة رسمياً للاقتراع والترشح الرئاسي وفق معايير الكفاءة والأمانة.',
  banner_level: 'info',
  allowed_batches: 'ST<=22',
  require_reason: '1',
  require_oath: '1'
};

/* ------------------------- أدوات عامة ومشتركة ------------------------- */
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_SIGN_SECRET = process.env.SESSION_SECRET || 'csa-election-iua-presidential-session-key-2026';

function now() {
  return new Date().toISOString();
}
function normalizeId(raw) {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 28);
}
function parseBatches(raw) {
  if (raw == null) return ['ST<=22'];
  return String(raw)
    .split(/[,،;\n\r\t ]+/)
    .map((s) => s.trim().toUpperCase().replace(/[^A-Z0-9_\-*<=]/g, ''))
    .filter(Boolean);
}
function formatBatchesString(raw) {
  const unique = [...new Set(parseBatches(raw))];
  return unique.join(', ');
}
function isIdValidForBatches(raw, batches) {
  const id = normalizeId(raw);
  if (!id || id.length < 5 || id.length > 28) return false;
  if (!/^[A-Z0-9_\-\.]{5,28}$/i.test(id)) return false;
  if (!batches || batches.length === 0) return true;
  for (const b of batches) {
    if (b === '*' || b === 'ALL') {
      if (/^ST\d{2}/.test(id) || /^[A-Z]{2,4}\d{2}/.test(id)) return true;
      continue;
    }
    const maxRule = b.match(/^([A-Z]{1,6})<=(\d{1,2})$/);
    if (maxRule) {
      const [, prefix, maxStr] = maxRule;
      const m = id.match(new RegExp('^' + prefix + '(\\d{2})'));
      if (m) {
        const num = Number(m[1]);
        if (num >= 1 && num <= Number(maxStr)) return true;
      }
      continue;
    }
    if (id.startsWith(b)) return true;
  }
  return false;
}
function explainBatchRejection(raw, batches) {
  const id = normalizeId(raw);
  if (!id || id.length < 5) return 'الرقم الجامعي قصير جداً (5 خانات على الأقل)';
  for (const b of (batches || [])) {
    const maxRule = b.match(/^([A-Z]{1,6})<=(\d{1,2})$/);
    if (maxRule) {
      const [, prefix, maxStr] = maxRule;
      const m = id.match(new RegExp('^' + prefix + '(\\d{2})'));
      if (m && Number(m[1]) > Number(maxStr)) {
        return `الدفعة ${prefix}${m[1]} غير مصرح لها (المقبول ${prefix}${maxStr} وما دونها رقمياً فقط، والأعلى مرفوض)`;
      }
      return `صيغة الرقم الجامعي يجب أن تبدأ بـ ${prefix} حتى الدفعة ${prefix}${maxStr} فقط`;
    }
  }
  return 'الرقم الجامعي خارج الدفعات المصرح لها حالياً';
}
function detectBatchForBatches(raw, batches) {
  const id = normalizeId(raw);
  const literal = (batches || []).filter(b => b !== '*' && b !== 'ALL' && !b.includes('<=')).slice().sort((a, b) => b.length - a.length);
  for (const b of literal) {
    if (id.startsWith(b)) return b;
  }
  const stMatch = id.match(/^([A-Z]{1,6}\d{2})/);
  return stMatch ? stMatch[1] : id.slice(0, 4);
}
function expandDisplayBatches(batches) {
  const out = [];
  for (const b of (batches || [])) {
    if (b === '*' || b === 'ALL') {
      out.push('ST22', 'ST21', 'ST20', 'ST19');
      continue;
    }
    const maxRule = b.match(/^([A-Z]{1,6})<=(\d{1,2})$/);
    if (maxRule) {
      const prefix = maxRule[1];
      const maxNum = Number(maxRule[2]);
      for (let i = 0; i < 4 && (maxNum - i) >= 1; i++) {
        out.push(prefix + String(maxNum - i).padStart(2, '0'));
      }
      continue;
    }
    out.push(b);
  }
  return [...new Set(out)];
}
function normalizePhone(raw) {
  return String(raw || '').replace(/[\s\-().]/g, '').slice(0, 20);
}
function validPhone(raw) {
  return /^\+?\d{9,15}$/.test(normalizePhone(raw));
}
function cleanText(raw, max) {
  let s = String(raw == null ? '' : raw)
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  if (max && s.length > max) s = s.slice(0, max);
  return s;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const calc = crypto.scryptSync(String(password), salt, 64);
  const exp = Buffer.from(hash, 'hex');
  return calc.length === exp.length && crypto.timingSafeEqual(calc, exp);
}

const RECEIPT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeReceipt() {
  let s = '';
  const bytes = crypto.randomBytes(8);
  for (let i = 0; i < 8; i++) s += RECEIPT_ALPHABET[bytes[i] % RECEIPT_ALPHABET.length];
  return `IUA-${s.slice(0, 4)}-${s.slice(4)}`;
}
function signReceiptWithSecret(secret, receipt, uid, candId, createdAt) {
  const key = process.env.SESSION_SECRET || secret || SESSION_SIGN_SECRET;
  const mac = crypto
    .createHmac('sha256', key)
    .update(`${receipt}|${uid}|${candId}|${createdAt}`)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();
  return `${mac.slice(0, 4)}-${mac.slice(4, 8)}-${mac.slice(8, 12)}-${mac.slice(12, 16)}`;
}

function signSession(payload) {
  const jsonStr = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const hmac = crypto.createHmac('sha256', SESSION_SIGN_SECRET).update(jsonStr).digest('base64url');
  return `${jsonStr}.${hmac}`;
}
function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [jsonStr, hmac] = token.split('.');
  if (!jsonStr || !hmac) return null;
  const expected = crypto.createHmac('sha256', SESSION_SIGN_SECRET).update(jsonStr).digest('base64url');
  if (hmac.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(jsonStr, 'base64url').toString('utf8'));
    if (!payload || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseDeviceInfo(ua) {
  const s = String(ua || '');
  let os = 'غير محدد';
  let deviceType = 'كمبيوتر';
  let browser = 'متصفح';
  let isMobile = false;

  if (/iPhone/i.test(s)) {
    isMobile = true;
    deviceType = 'هاتف آيفون (Apple iPhone)';
    const m = s.match(/OS (\d+[_\.]\d+)/i);
    os = m ? `iOS ${m[1].replace(/_/g, '.')}` : 'iOS';
  } else if (/iPad/i.test(s)) {
    isMobile = true;
    deviceType = 'جهاز لوحي (Apple iPad)';
    os = 'iPadOS';
  } else if (/Android/i.test(s)) {
    isMobile = true;
    const m = s.match(/Android\s+([0-9.]+)/i);
    os = m ? `Android ${m[1]}` : 'Android';
    const dev = s.match(/;\s*([^;]+?)\s+Build/i);
    deviceType = dev ? `هاتف أندرويد (${dev[1].trim()})` : 'هاتف أندرويد (Android)';
  } else if (/Windows NT 10\.0/i.test(s)) {
    deviceType = 'كمبيوتر شخصي (PC)';
    os = 'Windows 10/11';
  } else if (/Windows/i.test(s)) {
    deviceType = 'كمبيوتر شخصي (PC)';
    os = 'Windows';
  } else if (/Macintosh|Mac OS X/i.test(s)) {
    deviceType = 'كمبيوتر ماك (Mac)';
    os = 'macOS';
  } else if (/Linux/i.test(s)) {
    deviceType = 'كمبيوتر (Linux)';
    os = 'Linux';
  }

  if (/Edg\/([0-9]+)/i.test(s)) browser = 'Edge ' + RegExp.$1;
  else if (/Chrome\/([0-9]+)/i.test(s)) browser = 'Chrome ' + RegExp.$1;
  else if (/Safari\/([0-9]+)/i.test(s)) browser = 'Safari';
  else if (/Firefox\/([0-9]+)/i.test(s)) browser = 'Firefox ' + RegExp.$1;

  return {
    deviceType,
    os,
    browser,
    isMobile,
    summary: `${deviceType} · ${os} · ${browser}`
  };
}

function clientIp(req) {
  if (!req) return '';
  if (isServerless) {
    const vFwd = req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'] || req.headers['x-forwarded-for'];
    if (vFwd) return String(vFwd).split(',')[0].trim();
  }
  if (process.env.TRUST_PROXY === '1') {
    const fwd = req.headers['x-forwarded-for'] || req.headers['x-real-ip'];
    if (fwd) return String(fwd).split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || '';
}

function buildPublicConfigPayload(s) {
  const dl = s.voting_deadline || '';
  const deadlinePassed = dl ? Date.now() > new Date(dl).getTime() : false;
  const manualVotingOpen = s.voting_open === '1';
  return {
    election_title: s.election_title,
    hero_title: s.hero_title,
    hero_subtitle: s.hero_subtitle,
    president_statement: s.president_statement || '',
    voting_open: manualVotingOpen && !deadlinePassed,
    voting_manual_open: manualVotingOpen,
    deadline_passed: deadlinePassed,
    nominations_open: s.nominations_open === '1',
    results_public: s.results_public === '1',
    auto_approve: s.auto_approve === '1',
    voting_deadline: dl,
    election_dates: s.election_dates,
    footer_note: s.footer_note,
    college_name: s.college_name || 'كلية دراسات الحاسوب',
    university_name: s.university_name || 'جامعة إفريقيا العالمية',
    association_name: s.association_name || 'جمعية الحاسوب',
    banner_enabled: s.banner_enabled === '1',
    banner_text: s.banner_text || '',
    banner_level: s.banner_level || 'info',
    allowed_batches: s.allowed_batches ?? 'ST<=22',
    require_reason: s.require_reason !== '0',
    require_oath: s.require_oath !== '0'
  };
}

function computeResultsFromCollections(candidates, votes) {
  const counts = new Map();
  const batchCounts = new Map();
  const ips = new Set();

  for (const v of votes) {
    counts.set(Number(v.candidate_id), (counts.get(Number(v.candidate_id)) || 0) + 1);
    if (v.batch) batchCounts.set(v.batch, (batchCounts.get(v.batch) || 0) + 1);
    if (v.ip) ips.add(v.ip);
  }

  const approved = candidates
    .filter((c) => c.status === 'approved')
    .sort((a, b) => {
      const diff = (counts.get(Number(b.id)) || 0) - (counts.get(Number(a.id)) || 0);
      if (diff !== 0) return diff;
      return String(a.created_at).localeCompare(String(b.created_at));
    });

  const total = votes.length;
  const out = approved.map((c, i) => {
    const vCount = counts.get(Number(c.id)) || 0;
    return {
      rank: i + 1,
      id: c.id,
      name: c.name,
      batch: c.batch,
      department: c.department,
      votes: vCount,
      percent: total ? Math.round((vCount / total) * 1000) / 10 : 0
    };
  });

  const byBatch = [...batchCounts.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([batch, n]) => ({ batch, votes: n }));

  return {
    total,
    candidates: out,
    byBatch,
    integrity: {
      uniqueVoters: total,
      registeredIps: ips.size,
      pendingCandidates: candidates.filter((c) => c.status === 'pending').length
    }
  };
}

function computeStatsFromCollections(candidates, votes, messages, auditLog, batches) {
  const dayAgoIso = new Date(Date.now() - 86400000).toISOString();
  const byBatchMap = {};
  for (const b of expandDisplayBatches(batches)) byBatchMap[b] = 0;

  const candByBatchMap = {};
  for (const c of candidates) {
    if (!c.batch) continue;
    if (!candByBatchMap[c.batch]) candByBatchMap[c.batch] = { batch: c.batch, total: 0, approved: 0, pending: 0 };
    candByBatchMap[c.batch].total++;
    if (c.status === 'approved') candByBatchMap[c.batch].approved++;
    else if (c.status === 'pending') candByBatchMap[c.batch].pending++;
    if (byBatchMap[c.batch] === undefined) byBatchMap[c.batch] = 0;
  }

  const ipSet = new Set();
  let mobileVotes = 0;
  let desktopVotes = 0;
  let votesLast24h = 0;

  for (const v of votes) {
    if (v.batch) byBatchMap[v.batch] = (byBatchMap[v.batch] || 0) + 1;
    if (v.ip) ipSet.add(v.ip);
    if (parseDeviceInfo(v.user_agent).isMobile) mobileVotes++;
    else desktopVotes++;
    if (String(v.created_at) >= dayAgoIso) votesLast24h++;
  }

  const byBatch = Object.entries(byBatchMap)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([batch, count]) => ({ batch, votes: count }));
  const candidatesByBatch = Object.values(candByBatchMap).sort((a, b) => b.batch.localeCompare(a.batch));
  const activeBatchCount = byBatch.filter((b) => b.votes > 0).length;
  const failed24h = auditLog.filter(
    (a) => a.action === 'admin_login_failed' && String(a.created_at) >= dayAgoIso
  );

  return {
    candidatesTotal: candidates.length,
    candidatesPending: candidates.filter((c) => c.status === 'pending').length,
    candidatesApproved: candidates.filter((c) => c.status === 'approved').length,
    candidatesRejected: candidates.filter((c) => c.status === 'rejected').length,
    votesTotal: votes.length,
    votesST20: byBatchMap.ST20 || 0,
    votesST21: byBatchMap.ST21 || 0,
    votesST22: byBatchMap.ST22 || 0,
    votesST23: byBatchMap.ST23 || 0,
    byBatch,
    candidatesByBatch,
    activeBatchCount,
    deviceBreakdown: { mobile: mobileVotes, desktop: desktopVotes },
    votesLast24h,
    messagesNew: messages.filter((m) => m.status === 'new').length,
    messagesTotal: messages.length,
    auditTotal: auditLog.length,
    uniqueIps: ipSet.size,
    failedLogins24h: failed24h.length
  };
}

function stripSafeSettings(s) {
  const out = { ...s };
  delete out.secret;
  delete out.admin_pass_hash;
  delete out.session_min_iat;
  delete out.session_allow_rnd;
  return out;
}

function sanitizePublicCandidates(candidates) {
  return candidates
    .filter((c) => c.status === 'approved')
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .map((c) => ({
      id: c.id,
      name: c.name,
      university_id: c.university_id.length > 4
        ? `${c.university_id.slice(0, 4)}•••${c.university_id.slice(-2)}`
        : c.university_id,
      batch: c.batch,
      department: c.department,
      motto: c.motto || '',
      qualifications: c.qualifications,
      experience: c.experience,
      achievements: c.achievements
    }));
}

/* ============================================================
   محرك 1: Vercel Private Blob Store (لبيئات Serverless المشتركة)
   ============================================================ */
function createBlobDriver() {
  const blob = require('@vercel/blob');
  const PATHS = {
    settings: 'state/settings.json',
    candidates: 'state/candidates.json',
    votes: 'state/votes_ledger.json',
    messages: 'state/messages.json',
    audit: 'state/audit.json',
    sessions: 'state/sessions.json',
    voteGuard: (uid) => `state/vote_guards/${uid}.json`
  };

  // دمج الطلبات المتزامنة لنفس المسار داخل نفس نبضة الحاوية دون كاش دائم
  const inFlightReads = new Map();

  async function readJson(pathname, fallbackFactory) {
    if (inFlightReads.has(pathname)) {
      return inFlightReads.get(pathname);
    }
    const p = (async () => {
      const res = await blob.get(pathname, { access: 'private', useCache: false });
      if (!res || res.statusCode !== 200 || !res.stream) {
        return { exists: false, etag: null, data: fallbackFactory() };
      }
      const raw = await new Response(res.stream).text();
      const parsed = raw ? JSON.parse(raw) : fallbackFactory();
      return { exists: true, etag: res.blob.etag, data: parsed };
    })();
    inFlightReads.set(pathname, p);
    try {
      return await p;
    } finally {
      inFlightReads.delete(pathname);
    }
  }

  function isNotFoundError(err) {
    const name = String(err && err.name ? err.name : '');
    const msg = String(err && err.message ? err.message : '');
    return name === 'BlobNotFoundError' || /not\s*exist|not\s*found/i.test(msg);
  }

  function isConflictError(err) {
    const name = String(err && err.name ? err.name : '');
    const msg = String(err && err.message ? err.message : '');
    return name === 'BlobPreconditionFailedError' || /precondition|already exist|overwrite|concurrent/i.test(msg);
  }

  function cleanHeaderEtag(etag) {
    return String(etag || '').trim().replace(/^W\//i, '').replace(/^"+|"+$/g, '');
  }

  async function safeHead(target) {
    if (typeof blob.head !== 'function' || !target) return null;
    try {
      return await blob.head(target);
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw err;
    }
  }

  async function readForMutation(pathname, fallbackFactory) {
    const metaBefore = await safeHead(pathname);
    const res = await blob.get(pathname, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) {
      return { exists: false, etag: null, data: fallbackFactory() };
    }
    const raw = await new Response(res.stream).text();
    const parsed = raw ? JSON.parse(raw) : fallbackFactory();
    const metaAfter = await safeHead((res.blob && res.blob.url) || pathname);
    if (metaBefore && metaAfter && metaBefore.etag !== metaAfter.etag) {
      const conflict = new Error('Concurrent modification detected during read');
      conflict.name = 'BlobPreconditionFailedError';
      throw conflict;
    }
    const canonicalEtag = (metaAfter && metaAfter.etag)
      || (metaBefore && metaBefore.etag)
      || cleanHeaderEtag(res.blob && res.blob.etag);
    return { exists: true, etag: canonicalEtag, data: parsed };
  }

  async function mutateJson(pathname, fallbackFactory, mutatorFn) {
    const maxAttempts = 10;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const cur = await readForMutation(pathname, fallbackFactory);
        const outcome = await mutatorFn(structuredClone(cur.data), cur.exists);
        if (!outcome || !outcome.changed) return outcome ? outcome.result : undefined;

        const opts = cur.exists && cur.etag
          ? { access: 'private', contentType: 'application/json', cacheControlMaxAge: 0, allowOverwrite: true, ifMatch: cur.etag }
          : { access: 'private', contentType: 'application/json', cacheControlMaxAge: 0, allowOverwrite: false };
        await blob.put(pathname, JSON.stringify(outcome.nextData), opts);
        return outcome.result;
      } catch (err) {
        if (!isConflictError(err) || attempt === maxAttempts - 1) throw err;
        await new Promise((r) => setTimeout(r, 25 + Math.floor(Math.random() * 65)));
      }
    }
  }

  async function ensureSeededSettings() {
    const cur = await readJson(PATHS.settings, () => null);
    if (cur.exists && cur.data && cur.data.admin_pass_hash) return cur.data;

    return mutateJson(PATHS.settings, () => ({ ...DEFAULT_SETTINGS }), (data) => {
      let changed = false;
      const next = { ...DEFAULT_SETTINGS, ...(data || {}) };
      for (const k of Object.keys(DEFAULT_SETTINGS)) {
        if (data == null || data[k] === undefined) changed = true;
      }
      if (!next.secret) {
        next.secret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
        changed = true;
      }
      if (!next.admin_pass_hash) {
        next.admin_pass_hash = hashPassword(process.env.ADMIN_PASSWORD || 'ChangeMe@2026');
        changed = true;
      }
      return { changed, nextData: next, result: next };
    });
  }

  const colFactory = () => ({ nextId: 1, items: [] });

  return {
    driverName: 'vercel-blob',
    async seedSettings() { await ensureSeededSettings(); },
    async allSettings() { return await ensureSeededSettings(); },
    async getSetting(k) { const s = await ensureSeededSettings(); return s[k] !== undefined ? s[k] : null; },
    async setSetting(k, v) { return this.setSettingsBulk({ [k]: v }); },
    async setSettingsBulk(patch) {
      await ensureSeededSettings();
      let updated = null;
      await mutateJson(PATHS.settings, () => ({ ...DEFAULT_SETTINGS }), (data) => {
        const next = { ...DEFAULT_SETTINGS, ...data };
        delete next.support_whatsapp;
        delete next.support_email;
        let changed = (data && ('support_whatsapp' in data || 'support_email' in data)) || false;
        for (const [k, v] of Object.entries(patch)) {
          const strVal = String(v);
          if (next[k] !== strVal) {
            next[k] = strVal;
            changed = true;
          }
        }
        updated = next;
        return { changed, nextData: next, result: next };
      });
      return updated;
    },

    async createSession(ip) {
      const nowT = Date.now();
      const expT = nowT + SESSION_TTL_MS;
      const payload = { role: 'admin', ip: ip || '', iat: nowT, exp: expT, rnd: crypto.randomBytes(8).toString('hex') };
      const token = signSession(payload);
      const tokenHash = sha256(token);
      try {
        await mutateJson(PATHS.sessions, () => [], (list) => {
          const valid = (list || []).filter((x) => new Date(x.expires_at).getTime() > Date.now()).slice(0, 29);
          valid.unshift({
            token_hash: tokenHash,
            created_at: new Date(nowT).toISOString(),
            expires_at: new Date(expT).toISOString(),
            ip: ip || ''
          });
          return { changed: true, nextData: valid, result: true };
        });
      } catch {}
      return token;
    },

    async getSession(token) {
      const verified = verifySessionToken(token);
      if (!verified) return null;
      const s = await ensureSeededSettings();
      const minIat = Number(s.session_min_iat || 0);
      if (minIat > 0 && Number(verified.iat) < minIat && verified.rnd !== s.session_allow_rnd) {
        return null;
      }
      return {
        token_hash: sha256(token),
        created_at: new Date(verified.iat).toISOString(),
        expires_at: new Date(verified.exp).toISOString(),
        ip: verified.ip || ''
      };
    },

    async deleteSession(token) {
      const verified = verifySessionToken(token);
      const h = sha256(token || '');
      try {
        await mutateJson(PATHS.sessions, () => [], (list) => {
          const next = (list || []).filter((x) => x.token_hash !== h);
          return { changed: next.length !== (list || []).length, nextData: next, result: true };
        });
        if (verified && verified.rnd) {
          const s = await ensureSeededSettings();
          if (s.session_allow_rnd === verified.rnd) {
            await this.setSettingsBulk({ session_allow_rnd: '' });
          }
        }
      } catch {}
    },

    async activeSessions() {
      const res = await readJson(PATHS.sessions, () => []);
      const s = await ensureSeededSettings();
      const minIat = Number(s.session_min_iat || 0);
      return (res.data || []).filter((x) => {
        const expOk = new Date(x.expires_at).getTime() > Date.now();
        const iatOk = minIat === 0 || new Date(x.created_at).getTime() >= minIat;
        return expOk && iatOk;
      });
    },

    async revokeOtherSessions(currentToken) {
      const verified = verifySessionToken(currentToken);
      const h = sha256(currentToken || '');
      let removed = 0;
      await mutateJson(PATHS.sessions, () => [], (list) => {
        const kept = (list || []).filter((x) => x.token_hash === h);
        removed = (list || []).length - kept.length;
        return { changed: removed > 0, nextData: kept, result: removed };
      });
      await this.setSettingsBulk({
        session_min_iat: String(Date.now()),
        session_allow_rnd: verified ? String(verified.rnd || '') : ''
      });
      return Math.max(0, removed);
    },

    async audit(actor, action, detail, req) {
      const entry = {
        actor: cleanText(actor, 80),
        action: cleanText(action, 80),
        detail: cleanText(detail, 1000),
        ip: clientIp(req),
        user_agent: cleanText((req && req.headers['user-agent']) || '', 400),
        created_at: now()
      };
      await mutateJson(PATHS.audit, colFactory, (col) => {
        const id = col.nextId || 1;
        col.nextId = id + 1;
        col.items.unshift({ id, ...entry });
        if (col.items.length > 500) col.items = col.items.slice(0, 500);
        return { changed: true, nextData: col, result: id };
      });
    },

    async listAudit(limit) {
      const res = await readJson(PATHS.audit, colFactory);
      return (res.data.items || []).slice(0, Math.min(Number(limit) || 200, 500));
    },

    async addCandidate(data, req, forceStatus) {
      const s = await ensureSeededSettings();
      const batches = parseBatches(s.allowed_batches);
      const uid = normalizeId(data.university_id);
      const status = (forceStatus && ['pending', 'approved', 'rejected'].includes(forceStatus))
        ? forceStatus
        : (s.auto_approve === '1' ? 'approved' : 'pending');

      return mutateJson(PATHS.candidates, colFactory, (col) => {
        if (col.items.some((c) => c.university_id === uid)) {
          throw new Error('UNIQUE constraint failed: candidates.university_id');
        }
        const id = col.nextId || 1;
        col.nextId = id + 1;
        const ts = now();
        col.items.push({
          id,
          name: cleanText(data.name, 80),
          university_id: uid,
          batch: detectBatchForBatches(uid, batches),
          whatsapp: normalizePhone(data.whatsapp),
          department: cleanText(data.department, 80),
          motto: cleanText(data.motto, 140),
          qualifications: cleanText(data.qualifications, 4000),
          experience: cleanText(data.experience, 4000),
          achievements: cleanText(data.achievements, 4000),
          status,
          ip: clientIp(req),
          user_agent: cleanText((req && req.headers['user-agent']) || '', 400),
          created_at: ts,
          updated_at: ts
        });
        return { changed: true, nextData: col, result: id };
      });
    },

    async getCandidate(id) {
      const res = await readJson(PATHS.candidates, colFactory);
      return res.data.items.find((c) => c.id === Number(id)) || null;
    },

    async getCandidateByIdNumber(uid) {
      const res = await readJson(PATHS.candidates, colFactory);
      const norm = normalizeId(uid);
      return res.data.items.find((c) => c.university_id === norm) || null;
    },

    async listCandidates(status) {
      const [cRes, vRes] = await Promise.all([
        readJson(PATHS.candidates, colFactory),
        readJson(PATHS.votes, colFactory)
      ]);
      const voteCounts = new Map();
      for (const v of vRes.data.items || []) {
        voteCounts.set(Number(v.candidate_id), (voteCounts.get(Number(v.candidate_id)) || 0) + 1);
      }
      let rows = (cRes.data.items || []).slice();
      if (status && status !== 'all') rows = rows.filter((c) => c.status === status);
      rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return rows.map((c) => ({
        ...c,
        vote_count: voteCounts.get(Number(c.id)) || 0,
        device: parseDeviceInfo(c.user_agent)
      }));
    },

    async updateCandidate(id, fields) {
      const allowed = ['name', 'whatsapp', 'department', 'motto', 'qualifications', 'experience', 'achievements', 'status'];
      return mutateJson(PATHS.candidates, colFactory, (col) => {
        const idx = col.items.findIndex((c) => c.id === Number(id));
        if (idx < 0) return { changed: false, result: false };
        const cand = { ...col.items[idx] };
        let modified = false;
        for (const k of allowed) {
          if (fields[k] !== undefined) {
            let v = cleanText(fields[k], 4000);
            if (k === 'whatsapp') v = normalizePhone(v);
            cand[k] = v;
            modified = true;
          }
        }
        if (!modified) return { changed: false, result: false };
        cand.updated_at = now();
        col.items[idx] = cand;
        return { changed: true, nextData: col, result: true };
      });
    },

    async deleteCandidate(id) {
      let deleted = false;
      await mutateJson(PATHS.candidates, colFactory, (col) => {
        const lenBefore = col.items.length;
        col.items = col.items.filter((c) => c.id !== Number(id));
        deleted = col.items.length !== lenBefore;
        return { changed: deleted, nextData: col, result: deleted };
      });
      if (!deleted) return false;
      // حذف الأصوات المرتبطة وقفلها (مكافئ ON DELETE CASCADE)
      let removedVotes = [];
      await mutateJson(PATHS.votes, colFactory, (col) => {
        removedVotes = col.items.filter((v) => Number(v.candidate_id) === Number(id));
        if (!removedVotes.length) return { changed: false, result: true };
        col.items = col.items.filter((v) => Number(v.candidate_id) !== Number(id));
        return { changed: true, nextData: col, result: true };
      });
      if (removedVotes.length) {
        try { await blob.del(removedVotes.map((v) => PATHS.voteGuard(v.university_id))); } catch {}
      }
      return true;
    },

    async candidateVoteCount(id) {
      const vRes = await readJson(PATHS.votes, colFactory);
      return (vRes.data.items || []).filter((v) => Number(v.candidate_id) === Number(id)).length;
    },

    async addVote(data, req) {
      const s = await ensureSeededSettings();
      const batches = parseBatches(s.allowed_batches);
      const uid = normalizeId(data.university_id);
      const guardPath = PATHS.voteGuard(uid);
      const createdAt = now();

      // قفل ذري لمنع التكرار بالتزامن عبر كافة الحاويات
      try {
        await blob.put(
          guardPath,
          JSON.stringify({ uid, created_at: createdAt }),
          { access: 'private', contentType: 'application/json', cacheControlMaxAge: 0, allowOverwrite: false }
        );
      } catch (err) {
        if (isConflictError(err)) throw new Error('UNIQUE constraint failed: votes.university_id');
        throw err;
      }

      try {
        return await mutateJson(PATHS.votes, colFactory, (col) => {
          if (col.items.some((v) => v.university_id === uid)) {
            throw new Error('UNIQUE constraint failed: votes.university_id');
          }
          const existingReceipts = new Set(col.items.map((v) => v.receipt));
          let receipt = makeReceipt();
          while (existingReceipts.has(receipt)) receipt = makeReceipt();

          const id = col.nextId || 1;
          col.nextId = id + 1;
          const sig = signReceiptWithSecret(s.secret, receipt, uid, Number(data.candidate_id), createdAt);
          const voteRow = {
            id,
            candidate_id: Number(data.candidate_id),
            voter_name: cleanText(data.voter_name, 80),
            university_id: uid,
            batch: detectBatchForBatches(uid, batches),
            reason: cleanText(data.reason, 1500),
            receipt,
            sig,
            ip: clientIp(req),
            user_agent: cleanText((req && req.headers['user-agent']) || '', 400),
            created_at: createdAt
          };
          col.items.push(voteRow);
          return { changed: true, nextData: col, result: { id, receipt, sig, createdAt } };
        });
      } catch (err) {
        try { await blob.del(guardPath); } catch {}
        throw err;
      }
    },

    async hasVoted(uid) {
      const vRes = await readJson(PATHS.votes, colFactory);
      const norm = normalizeId(uid);
      return (vRes.data.items || []).some((v) => v.university_id === norm);
    },

    async checkVoterEligibility(uidRaw) {
      const [s, cRes, vRes] = await Promise.all([
        ensureSeededSettings(),
        readJson(PATHS.candidates, colFactory),
        readJson(PATHS.votes, colFactory)
      ]);
      const batches = parseBatches(s.allowed_batches);
      const uid = normalizeId(uidRaw);
      const valid = isIdValidForBatches(uid, batches);
      const batch = valid ? detectBatchForBatches(uid, batches) : '';
      return {
        normalized: uid,
        valid,
        batch,
        rejectionReason: valid ? '' : explainBatchRejection(uid, batches),
        alreadyVoted: valid ? (vRes.data.items || []).some((v) => v.university_id === uid) : false,
        hasNominated: valid ? (cRes.data.items || []).some((c) => c.university_id === uid) : false,
        allowedBatches: batches
      };
    },

    async getVoteByReceipt(receipt) {
      const norm = String(receipt || '').trim().toUpperCase();
      const [vRes, cRes] = await Promise.all([
        readJson(PATHS.votes, colFactory),
        readJson(PATHS.candidates, colFactory)
      ]);
      const vote = (vRes.data.items || []).find((v) => String(v.receipt || '').toUpperCase() === norm);
      if (!vote) return null;
      const cand = (cRes.data.items || []).find((c) => Number(c.id) === Number(vote.candidate_id));
      return {
        ...vote,
        candidate_name: cand ? cand.name : null,
        candidate_batch: cand ? cand.batch : null,
        candidate_department: cand ? cand.department : null
      };
    },

    async verifyReceiptSignature(vote) {
      if (!vote || !vote.sig) return false;
      const s = await ensureSeededSettings();
      const expected = signReceiptWithSecret(s.secret, vote.receipt, vote.university_id, vote.candidate_id, vote.created_at);
      return vote.sig === expected;
    },

    async getVote(id) {
      const vRes = await readJson(PATHS.votes, colFactory);
      return (vRes.data.items || []).find((v) => v.id === Number(id)) || null;
    },

    async listVotes() {
      const [vRes, cRes] = await Promise.all([
        readJson(PATHS.votes, colFactory),
        readJson(PATHS.candidates, colFactory)
      ]);
      const cMap = new Map((cRes.data.items || []).map((c) => [Number(c.id), c]));
      const ipCounts = new Map();
      for (const v of vRes.data.items || []) {
        if (v.ip) ipCounts.set(v.ip, (ipCounts.get(v.ip) || 0) + 1);
      }
      return (vRes.data.items || [])
        .slice()
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .map((v) => {
          const cand = cMap.get(Number(v.candidate_id));
          return {
            ...v,
            candidate_name: cand ? cand.name : null,
            candidate_uid: cand ? cand.university_id : null,
            ip_count: v.ip ? (ipCounts.get(v.ip) || 1) : 0,
            device: parseDeviceInfo(v.user_agent)
          };
        });
    },

    async deleteVote(id) {
      let target = null;
      const removed = await mutateJson(PATHS.votes, colFactory, (col) => {
        target = col.items.find((v) => v.id === Number(id)) || null;
        if (!target) return { changed: false, result: false };
        col.items = col.items.filter((v) => v.id !== Number(id));
        return { changed: true, nextData: col, result: true };
      });
      if (removed && target) {
        try { await blob.del(PATHS.voteGuard(target.university_id)); } catch {}
      }
      return removed;
    },

    async clearVotes() {
      let count = 0;
      await mutateJson(PATHS.votes, colFactory, (col) => {
        count = col.items.length;
        if (count === 0) return { changed: false, result: 0 };
        col.items = [];
        return { changed: true, nextData: col, result: count };
      });
      try {
        let hasMore = true;
        let cursor;
        while (hasMore) {
          const listed = await blob.list({ prefix: PATHS.voteGuard(''), limit: 1000, cursor });
          if (listed.blobs && listed.blobs.length) {
            await blob.del(listed.blobs.map((b) => b.url));
          }
          hasMore = listed.hasMore;
          cursor = listed.cursor;
        }
      } catch {}
      return count;
    },

    async resultsAggregate() {
      const [cRes, vRes] = await Promise.all([
        readJson(PATHS.candidates, colFactory),
        readJson(PATHS.votes, colFactory)
      ]);
      return computeResultsFromCollections(cRes.data.items || [], vRes.data.items || []);
    },

    async publicStats() {
      const [s, cRes, vRes] = await Promise.all([
        ensureSeededSettings(),
        readJson(PATHS.candidates, colFactory),
        readJson(PATHS.votes, colFactory)
      ]);
      const isPub = s.results_public === '1';
      const candidatesList = cRes.data.items || [];
      const approvedCands = candidatesList.filter((c) => c.status === 'approved');
      const candCounts = new Map();
      for (const c of approvedCands) if (c.batch) candCounts.set(c.batch, (candCounts.get(c.batch) || 0) + 1);
      const votes = vRes.data.items || [];
      const batchCounts = new Map();
      if (isPub) {
        for (const v of votes) if (v.batch) batchCounts.set(v.batch, (batchCounts.get(v.batch) || 0) + 1);
      }
      return {
        candidates: approvedCands.length,
        candidatesByBatch: [...candCounts.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([batch, n]) => ({ batch, count: n })),
        votes: isPub ? votes.length : 0,
        byBatch: isPub ? [...batchCounts.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([batch, n]) => ({ batch, votes: n })) : [],
        results_public: isPub
      };
    },

    async bootstrapPublic() {
      const [s, cRes, vRes] = await Promise.all([
        ensureSeededSettings(),
        readJson(PATHS.candidates, colFactory),
        readJson(PATHS.votes, colFactory)
      ]);
      const config = buildPublicConfigPayload(s);
      const candidatesList = cRes.data.items || [];
      const approvedCands = candidatesList.filter((c) => c.status === 'approved');
      const candCounts = new Map();
      for (const c of approvedCands) if (c.batch) candCounts.set(c.batch, (candCounts.get(c.batch) || 0) + 1);
      const votesList = vRes.data.items || [];
      const isPub = config.results_public;
      const batchCounts = new Map();
      if (isPub) {
        for (const v of votesList) if (v.batch) batchCounts.set(v.batch, (batchCounts.get(v.batch) || 0) + 1);
      }
      return {
        config,
        stats: {
          candidates: approvedCands.length,
          candidatesByBatch: [...candCounts.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([batch, n]) => ({ batch, count: n })),
          votes: isPub ? votesList.length : 0,
          byBatch: isPub ? [...batchCounts.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([batch, n]) => ({ batch, votes: n })) : [],
          results_public: isPub
        },
        candidates: sanitizePublicCandidates(candidatesList),
        results: isPub ? computeResultsFromCollections(candidatesList, votesList) : null
      };
    },

    async addMessage(data, req) {
      const ref = 'MSG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      await mutateJson(PATHS.messages, colFactory, (col) => {
        const id = col.nextId || 1;
        col.nextId = id + 1;
        col.items.push({
          id,
          ref,
          name: cleanText(data.name, 80),
          whatsapp: normalizePhone(data.whatsapp),
          subject: cleanText(data.subject, 120),
          body: cleanText(data.body, 3000),
          status: 'new',
          reply: '',
          ip: clientIp(req),
          user_agent: cleanText((req && req.headers['user-agent']) || '', 400),
          created_at: now(),
          replied_at: ''
        });
        return { changed: true, nextData: col, result: ref };
      });
      return ref;
    },

    async getMessageByRef(ref) {
      const norm = String(ref || '').trim().toUpperCase();
      const res = await readJson(PATHS.messages, colFactory);
      return (res.data.items || []).find((m) => m.ref === norm) || null;
    },

    async listMessages() {
      const res = await readJson(PATHS.messages, colFactory);
      return (res.data.items || []).slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    },

    async updateMessage(id, fields) {
      return mutateJson(PATHS.messages, colFactory, (col) => {
        const idx = col.items.findIndex((m) => m.id === Number(id));
        if (idx < 0) return { changed: false, result: false };
        const m = { ...col.items[idx] };
        let mod = false;
        if (fields.status !== undefined) { m.status = cleanText(fields.status, 20); mod = true; }
        if (fields.reply !== undefined) {
          m.reply = cleanText(fields.reply, 3000);
          m.replied_at = fields.reply ? now() : '';
          if (fields.reply) m.status = 'replied';
          mod = true;
        }
        if (!mod) return { changed: false, result: false };
        col.items[idx] = m;
        return { changed: true, nextData: col, result: true };
      });
    },

    async deleteMessage(id) {
      return mutateJson(PATHS.messages, colFactory, (col) => {
        const lenBefore = col.items.length;
        col.items = col.items.filter((m) => m.id !== Number(id));
        return { changed: col.items.length !== lenBefore, nextData: col, result: col.items.length !== lenBefore };
      });
    },

    async stats() {
      const [s, cRes, vRes, mRes, aRes] = await Promise.all([
        ensureSeededSettings(),
        readJson(PATHS.candidates, colFactory),
        readJson(PATHS.votes, colFactory),
        readJson(PATHS.messages, colFactory),
        readJson(PATHS.audit, colFactory)
      ]);
      return computeStatsFromCollections(
        cRes.data.items || [],
        vRes.data.items || [],
        mRes.data.items || [],
        aRes.data.items || [],
        parseBatches(s.allowed_batches)
      );
    },

    async securityOverview(currentToken) {
      const [s, aRes, sessions] = await Promise.all([
        ensureSeededSettings(),
        readJson(PATHS.audit, colFactory),
        this.activeSessions()
      ]);
      const dayAgoIso = new Date(Date.now() - 86400000).toISOString();
      const failed = (aRes.data.items || [])
        .filter((a) => a.action === 'admin_login_failed' && String(a.created_at) >= dayAgoIso)
        .slice(0, 20);
      const h = sha256(currentToken || '');
      const current = sessions.find((x) => x.token_hash === h) || null;
      return {
        defaultPasswordInUse: verifyPassword(process.env.ADMIN_PASSWORD || 'ChangeMe@2026', s.admin_pass_hash),
        failedLogins24h: failed.length,
        failedLogins: failed,
        sessionsCount: sessions.length,
        sessions,
        currentSession: current,
        trustProxy: Boolean(isServerless || process.env.TRUST_PROXY === '1'),
        https: Boolean(isServerless || process.env.HTTPS === '1'),
        persistentStorage: true,
        storageEngine: 'vercel-blob'
      };
    }
  };
}

/* ============================================================
   محرك 2: SQLite المحلي المدمج (node:sqlite)
   ============================================================ */
function createSqliteDriver() {
  const { DatabaseSync } = require('node:sqlite');
  const DATA_DIR = process.env.DATA_DIR || (isServerless ? path.join('/tmp', 'csa-data') : path.join(__dirname, 'data'));
  const DB_FILE = path.join(DATA_DIR, 'app.db');
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const db = new DatabaseSync(DB_FILE);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS candidates (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, university_id TEXT NOT NULL UNIQUE,
      batch TEXT NOT NULL, whatsapp TEXT NOT NULL, department TEXT NOT NULL DEFAULT '',
      motto TEXT NOT NULL DEFAULT '', qualifications TEXT NOT NULL DEFAULT '',
      experience TEXT NOT NULL DEFAULT '', achievements TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending', ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      voter_name TEXT NOT NULL, university_id TEXT NOT NULL UNIQUE, batch TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '', receipt TEXT NOT NULL DEFAULT '', sig TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_votes_candidate ON votes(candidate_id);
    CREATE INDEX IF NOT EXISTS idx_votes_ip ON votes(ip);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      whatsapp TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new', reply TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, replied_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, ip TEXT NOT NULL DEFAULT ''
    );
  `);

  (function migrate() {
    const sessCols = db.prepare(`PRAGMA table_info(sessions)`).all().map((c) => c.name);
    if (!sessCols.includes('token_hash')) {
      db.exec(`DROP TABLE sessions; CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, ip TEXT NOT NULL DEFAULT '');`);
    }
    const voteCols = db.prepare(`PRAGMA table_info(votes)`).all().map((c) => c.name);
    if (!voteCols.includes('receipt')) db.exec(`ALTER TABLE votes ADD COLUMN receipt TEXT NOT NULL DEFAULT ''`);
    if (!voteCols.includes('reason')) db.exec(`ALTER TABLE votes ADD COLUMN reason TEXT NOT NULL DEFAULT ''`);
    if (!voteCols.includes('sig')) db.exec(`ALTER TABLE votes ADD COLUMN sig TEXT NOT NULL DEFAULT ''`);
    const candCols = db.prepare(`PRAGMA table_info(candidates)`).all().map((c) => c.name);
    if (!candCols.includes('motto')) db.exec(`ALTER TABLE candidates ADD COLUMN motto TEXT NOT NULL DEFAULT ''`);
  })();

  function getS(key) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : null;
  }
  function setS(key, value) {
    db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(String(key), String(value));
  }
  function allS() {
    const out = {};
    for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
    return out;
  }
  function seedS() {
    const ins = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
    if (!getS('secret')) setS('secret', process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'));
    if (!getS('admin_pass_hash')) setS('admin_pass_hash', hashPassword(process.env.ADMIN_PASSWORD || 'ChangeMe@2026'));
  }
  seedS();
  try { db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString()); } catch {}

  return {
    driverName: 'sqlite',
    db,
    async seedSettings() { seedS(); },
    async allSettings() { return allS(); },
    async getSetting(k) { return getS(k); },
    async setSetting(k, v) { setS(k, v); return allS(); },
    async setSettingsBulk(patch) {
      db.exec('BEGIN');
      try {
        for (const [k, v] of Object.entries(patch)) setS(k, v);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return allS();
    },

    async createSession(ip) {
      const nowT = Date.now();
      const expT = nowT + SESSION_TTL_MS;
      const token = signSession({ role: 'admin', ip: ip || '', iat: nowT, exp: expT, rnd: crypto.randomBytes(8).toString('hex') });
      try {
        db.prepare('INSERT INTO sessions (token_hash, created_at, expires_at, ip) VALUES (?, ?, ?, ?)')
          .run(sha256(token), new Date(nowT).toISOString(), new Date(expT).toISOString(), ip || '');
      } catch {}
      return token;
    },

    async getSession(token) {
      const verified = verifySessionToken(token);
      if (!verified) return null;
      const minIat = Number(getS('session_min_iat') || 0);
      if (minIat > 0 && Number(verified.iat) < minIat && verified.rnd !== getS('session_allow_rnd')) {
        return null;
      }
      try {
        const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token));
        if (row) {
          if (new Date(row.expires_at).getTime() < Date.now()) {
            db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
            return null;
          }
          return row;
        }
      } catch {}
      return { token_hash: sha256(token), created_at: new Date(verified.iat).toISOString(), expires_at: new Date(verified.exp).toISOString(), ip: verified.ip || '' };
    },

    async deleteSession(token) {
      try { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token || '')); } catch {}
    },

    async activeSessions() {
      const minIat = Number(getS('session_min_iat') || 0);
      const rows = db.prepare('SELECT created_at, expires_at, ip FROM sessions WHERE expires_at > ? ORDER BY created_at DESC').all(new Date().toISOString());
      return minIat > 0 ? rows.filter((r) => new Date(r.created_at).getTime() >= minIat) : rows;
    },

    async revokeOtherSessions(currentToken) {
      const verified = verifySessionToken(currentToken);
      const h = sha256(currentToken || '');
      const n = Number(db.prepare('DELETE FROM sessions WHERE token_hash <> ?').run(h).changes);
      setS('session_min_iat', String(Date.now()));
      setS('session_allow_rnd', verified ? String(verified.rnd || '') : '');
      return n;
    },

    async audit(actor, action, detail, req) {
      db.prepare(`INSERT INTO audit_log (actor, action, detail, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(cleanText(actor, 80), cleanText(action, 80), cleanText(detail, 1000), clientIp(req), cleanText((req && req.headers['user-agent']) || '', 400), now());
    },
    async listAudit(limit) {
      return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(Math.min(Number(limit) || 200, 1000));
    },

    async addCandidate(data, req, forceStatus) {
      const batches = parseBatches(getS('allowed_batches'));
      const id = normalizeId(data.university_id);
      const status = (forceStatus && ['pending', 'approved', 'rejected'].includes(forceStatus))
        ? forceStatus
        : (getS('auto_approve') === '1' ? 'approved' : 'pending');
      const res = db.prepare(
        `INSERT INTO candidates (name, university_id, batch, whatsapp, department, motto, qualifications, experience, achievements, status, ip, user_agent, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        cleanText(data.name, 80), id, detectBatchForBatches(id, batches), normalizePhone(data.whatsapp),
        cleanText(data.department, 80), cleanText(data.motto, 140), cleanText(data.qualifications, 4000),
        cleanText(data.experience, 4000), cleanText(data.achievements, 4000), status,
        clientIp(req), cleanText((req && req.headers['user-agent']) || '', 400), now(), now()
      );
      return Number(res.lastInsertRowid);
    },
    async getCandidate(id) { return db.prepare('SELECT * FROM candidates WHERE id = ?').get(Number(id)) || null; },
    async getCandidateByIdNumber(uid) { return db.prepare('SELECT * FROM candidates WHERE university_id = ?').get(normalizeId(uid)) || null; },
    async listCandidates(status) {
      const sql = `SELECT c.*, (SELECT COUNT(*) FROM votes v WHERE v.candidate_id = c.id) AS vote_count FROM candidates c`;
      const rows = (status && status !== 'all')
        ? db.prepare(`${sql} WHERE c.status = ? ORDER BY c.created_at DESC`).all(status)
        : db.prepare(`${sql} ORDER BY c.created_at DESC`).all();
      return rows.map((c) => ({ ...c, vote_count: Number(c.vote_count || 0), device: parseDeviceInfo(c.user_agent) }));
    },
    async updateCandidate(id, fields) {
      const allowed = ['name', 'whatsapp', 'department', 'motto', 'qualifications', 'experience', 'achievements', 'status'];
      const sets = [], vals = [];
      for (const k of allowed) {
        if (fields[k] !== undefined) {
          let v = cleanText(fields[k], 4000);
          if (k === 'whatsapp') v = normalizePhone(v);
          sets.push(`${k} = ?`); vals.push(v);
        }
      }
      if (!sets.length) return false;
      sets.push('updated_at = ?'); vals.push(now(), Number(id));
      db.prepare(`UPDATE candidates SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
      return true;
    },
    async deleteCandidate(id) { return db.prepare('DELETE FROM candidates WHERE id = ?').run(Number(id)).changes > 0; },
    async candidateVoteCount(id) { return Number(db.prepare('SELECT COUNT(*) AS n FROM votes WHERE candidate_id = ?').get(Number(id)).n); },

    async addVote(data, req) {
      const batches = parseBatches(getS('allowed_batches'));
      const uid = normalizeId(data.university_id);
      const receipt = makeReceipt();
      const createdAt = now();
      const sig = signReceiptWithSecret(getS('secret'), receipt, uid, Number(data.candidate_id), createdAt);
      const res = db.prepare(
        `INSERT INTO votes (candidate_id, voter_name, university_id, batch, reason, receipt, sig, ip, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(Number(data.candidate_id), cleanText(data.voter_name, 80), uid, detectBatchForBatches(uid, batches), cleanText(data.reason, 1500), receipt, sig, clientIp(req), cleanText((req && req.headers['user-agent']) || '', 400), createdAt);
      return { id: Number(res.lastInsertRowid), receipt, sig, createdAt };
    },
    async hasVoted(uid) { return !!db.prepare('SELECT id FROM votes WHERE university_id = ?').get(normalizeId(uid)); },
    async checkVoterEligibility(uidRaw) {
      const batches = parseBatches(getS('allowed_batches'));
      const uid = normalizeId(uidRaw);
      const valid = isIdValidForBatches(uid, batches);
      const batch = valid ? detectBatchForBatches(uid, batches) : '';
      return {
        normalized: uid, valid, batch,
        rejectionReason: valid ? '' : explainBatchRejection(uid, batches),
        alreadyVoted: valid ? !!db.prepare('SELECT id FROM votes WHERE university_id = ?').get(uid) : false,
        hasNominated: valid ? !!db.prepare('SELECT id FROM candidates WHERE university_id = ?').get(uid) : false,
        allowedBatches: batches
      };
    },
    async getVoteByReceipt(receipt) {
      return db.prepare(`
        SELECT v.*, c.name AS candidate_name, c.batch AS candidate_batch, c.department AS candidate_department
        FROM votes v LEFT JOIN candidates c ON v.candidate_id = c.id WHERE UPPER(v.receipt) = ?
      `).get(String(receipt || '').trim().toUpperCase()) || null;
    },
    async verifyReceiptSignature(vote) {
      if (!vote || !vote.sig) return false;
      const expected = signReceiptWithSecret(getS('secret'), vote.receipt, vote.university_id, vote.candidate_id, vote.created_at);
      return vote.sig === expected;
    },
    async getVote(id) { return db.prepare('SELECT * FROM votes WHERE id = ?').get(Number(id)) || null; },
    async listVotes() {
      return db.prepare(`
        SELECT v.*, c.name AS candidate_name, c.university_id AS candidate_uid,
          (SELECT COUNT(*) FROM votes v2 WHERE v2.ip = v.ip AND v.ip <> '') AS ip_count
        FROM votes v LEFT JOIN candidates c ON c.id = v.candidate_id ORDER BY v.created_at DESC
      `).all().map((v) => ({ ...v, device: parseDeviceInfo(v.user_agent) }));
    },
    async deleteVote(id) { return db.prepare('DELETE FROM votes WHERE id = ?').run(Number(id)).changes > 0; },
    async clearVotes() {
      const n = Number(db.prepare('SELECT COUNT(*) AS n FROM votes').get().n);
      db.prepare('DELETE FROM votes').run();
      return n;
    },
    async resultsAggregate() {
      return computeResultsFromCollections(
        db.prepare('SELECT * FROM candidates').all(),
        db.prepare('SELECT * FROM votes').all()
      );
    },
    async publicStats() {
      const isPub = getS('results_public') === '1';
      const approved = db.prepare(`SELECT batch, COUNT(*) AS n FROM candidates WHERE status='approved' GROUP BY batch ORDER BY batch DESC`).all();
      const c = approved.reduce((acc, r) => acc + Number(r.n), 0);
      const candidatesByBatch = approved.map((r) => ({ batch: r.batch, count: Number(r.n) }));
      const votes = isPub ? Number(db.prepare('SELECT COUNT(*) AS n FROM votes').get().n) : 0;
      const byBatch = isPub
        ? db.prepare('SELECT batch, COUNT(*) AS n FROM votes GROUP BY batch ORDER BY batch DESC').all().map((b) => ({ batch: b.batch, votes: Number(b.n) }))
        : [];
      return { candidates: c, candidatesByBatch, votes, byBatch, results_public: isPub };
    },
    async bootstrapPublic() {
      const s = allS();
      const config = buildPublicConfigPayload(s);
      const cands = db.prepare('SELECT * FROM candidates').all();
      const approvedCands = cands.filter((c) => c.status === 'approved');
      const candCounts = new Map();
      for (const c of approvedCands) if (c.batch) candCounts.set(c.batch, (candCounts.get(c.batch) || 0) + 1);
      const votes = db.prepare('SELECT * FROM votes').all();
      const isPub = config.results_public;
      const batchCounts = new Map();
      if (isPub) for (const v of votes) if (v.batch) batchCounts.set(v.batch, (batchCounts.get(v.batch) || 0) + 1);
      return {
        config,
        stats: {
          candidates: approvedCands.length,
          candidatesByBatch: [...candCounts.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([batch, n]) => ({ batch, count: n })),
          votes: isPub ? votes.length : 0,
          byBatch: isPub ? [...batchCounts.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([batch, n]) => ({ batch, votes: n })) : [],
          results_public: isPub
        },
        candidates: sanitizePublicCandidates(cands),
        results: isPub ? computeResultsFromCollections(cands, votes) : null
      };
    },

    async addMessage(data, req) {
      const ref = 'MSG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      db.prepare(`INSERT INTO messages (ref, name, whatsapp, subject, body, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(ref, cleanText(data.name, 80), normalizePhone(data.whatsapp), cleanText(data.subject, 120), cleanText(data.body, 3000), clientIp(req), cleanText((req && req.headers['user-agent']) || '', 400), now());
      return ref;
    },
    async getMessageByRef(ref) { return db.prepare('SELECT * FROM messages WHERE ref = ?').get(String(ref || '').trim().toUpperCase()) || null; },
    async listMessages() { return db.prepare('SELECT * FROM messages ORDER BY created_at DESC').all(); },
    async updateMessage(id, fields) {
      const sets = [], vals = [];
      if (fields.status !== undefined) { sets.push('status = ?'); vals.push(cleanText(fields.status, 20)); }
      if (fields.reply !== undefined) {
        sets.push('reply = ?', 'replied_at = ?');
        vals.push(cleanText(fields.reply, 3000), fields.reply ? now() : '');
        if (fields.reply) { sets.push('status = ?'); vals.push('replied'); }
      }
      if (!sets.length) return false;
      vals.push(Number(id));
      db.prepare(`UPDATE messages SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
      return true;
    },
    async deleteMessage(id) { return db.prepare('DELETE FROM messages WHERE id = ?').run(Number(id)).changes > 0; },

    async stats() {
      return computeStatsFromCollections(
        db.prepare('SELECT * FROM candidates').all(),
        db.prepare('SELECT * FROM votes').all(),
        db.prepare('SELECT * FROM messages').all(),
        db.prepare('SELECT * FROM audit_log').all(),
        parseBatches(getS('allowed_batches'))
      );
    },
    async securityOverview(currentToken) {
      const dayAgo = new Date(Date.now() - 86400000).toISOString();
      const failed = db.prepare(`SELECT actor, detail, ip, user_agent, created_at FROM audit_log WHERE action='admin_login_failed' AND created_at >= ? ORDER BY id DESC LIMIT 20`).all(dayAgo);
      const sessions = await this.activeSessions();
      const h = sha256(currentToken || '');
      const current = db.prepare('SELECT created_at, expires_at, ip FROM sessions WHERE token_hash = ?').get(h) || null;
      return {
        defaultPasswordInUse: verifyPassword(process.env.ADMIN_PASSWORD || 'ChangeMe@2026', getS('admin_pass_hash')),
        failedLogins24h: failed.length,
        failedLogins: failed,
        sessionsCount: sessions.length,
        sessions,
        currentSession: current,
        trustProxy: Boolean(isServerless || process.env.TRUST_PROXY === '1'),
        https: Boolean(isServerless || process.env.HTTPS === '1'),
        persistentStorage: !isServerless,
        storageEngine: 'sqlite'
      };
    }
  };
}

const engine = USE_BLOB ? createBlobDriver() : createSqliteDriver();

module.exports = {
  driverName: engine.driverName,
  seedSettings: () => engine.seedSettings(),
  allSettings: () => engine.allSettings(),
  safeSettings: async () => stripSafeSettings(await engine.allSettings()),
  getSetting: (k) => engine.getSetting(k),
  setSetting: (k, v) => engine.setSetting(k, v),
  setSettingsBulk: (patch) => engine.setSettingsBulk(patch),
  getAllowedBatches: async () => parseBatches(await engine.getSetting('allowed_batches')),
  validId: async (raw) => isIdValidForBatches(raw, parseBatches(await engine.getSetting('allowed_batches'))),
  rejectionReason: async (raw) => explainBatchRejection(raw, parseBatches(await engine.getSetting('allowed_batches'))),
  batchOf: async (raw) => detectBatchForBatches(raw, parseBatches(await engine.getSetting('allowed_batches'))),

  hashPassword,
  verifyPassword,
  defaultPasswordInUse: async () => verifyPassword(process.env.ADMIN_PASSWORD || 'ChangeMe@2026', await engine.getSetting('admin_pass_hash')),

  createSession: (ip) => engine.createSession(ip),
  getSession: (token) => engine.getSession(token),
  deleteSession: (token) => engine.deleteSession(token),
  activeSessions: () => engine.activeSessions(),
  revokeOtherSessions: (token) => engine.revokeOtherSessions(token),

  normalizeId,
  parseBatches,
  formatBatchesString,
  validPhone,
  normalizePhone,
  cleanText,
  now,
  clientIp,
  parseDeviceInfo,
  buildPublicConfigPayload,

  audit: (actor, action, detail, req) => engine.audit(actor, action, detail, req),
  listAudit: (limit) => engine.listAudit(limit),

  addCandidate: (data, req, forceStatus) => engine.addCandidate(data, req, forceStatus),
  getCandidate: (id) => engine.getCandidate(id),
  getCandidateByIdNumber: (uid) => engine.getCandidateByIdNumber(uid),
  listCandidates: (status) => engine.listCandidates(status),
  updateCandidate: (id, fields) => engine.updateCandidate(id, fields),
  deleteCandidate: (id) => engine.deleteCandidate(id),
  candidateVoteCount: (id) => engine.candidateVoteCount(id),

  addVote: (data, req) => engine.addVote(data, req),
  hasVoted: (uid) => engine.hasVoted(uid),
  checkVoterEligibility: (uid) => engine.checkVoterEligibility(uid),
  getVote: (id) => engine.getVote(id),
  getVoteByReceipt: (receipt) => engine.getVoteByReceipt(receipt),
  verifyReceiptSignature: (vote) => engine.verifyReceiptSignature(vote),
  listVotes: () => engine.listVotes(),
  deleteVote: (id) => engine.deleteVote(id),
  clearVotes: () => engine.clearVotes(),
  resultsAggregate: () => engine.resultsAggregate(),
  publicStats: () => engine.publicStats(),
  bootstrapPublic: () => engine.bootstrapPublic(),

  addMessage: (data, req) => engine.addMessage(data, req),
  getMessageByRef: (ref) => engine.getMessageByRef(ref),
  listMessages: () => engine.listMessages(),
  updateMessage: (id, fields) => engine.updateMessage(id, fields),
  deleteMessage: (id) => engine.deleteMessage(id),

  stats: () => engine.stats(),
  securityOverview: (token) => engine.securityOverview(token)
};
