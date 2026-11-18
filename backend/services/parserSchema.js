// The one shape every parsed message must have, whoever produced it (AI or keyword fallback).
// normaliseParse() never trusts its input: unknown values become safe defaults.

const NEEDS = ['rescue', 'food', 'water', 'medical', 'shelter', 'other'];
const SPECIAL_NEEDS = ['pregnant', 'elderly', 'infant', 'children', 'disabled', 'medical_condition'];
const LANGUAGES = ['ta', 'en', 'mixed'];

const TAMIL_RE = /[஀-௿]/;
const LATIN_WORD_RE = /[A-Za-z]{2,}/g;

/** Lower-case, drop dots/hyphens/extra spaces: "K.K. Nagar" -> "kk nagar" */
const normName = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[.\-_,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Build a lookup from every spelling (name, Tamil name, aliases) to the canonical area name */
const buildAreaIndex = (areas = []) => {
  const index = new Map();
  for (const a of areas) {
    const keys = [a.name, a.tamil_name, ...(a.aliases || [])].filter(Boolean);
    for (const k of keys) {
      index.set(normName(k), a.name);
      index.set(normName(k).replace(/ /g, ''), a.name); // "tnagar"
    }
  }
  return index;
};

const matchArea = (value, areaIndex) => {
  if (!value || !areaIndex) return null;
  const n = normName(value);
  return areaIndex.get(n) || areaIndex.get(n.replace(/ /g, '')) || null;
};

/** Script-based language guess (AI may override for Tamil written in English letters) */
const detectLanguage = (text) => {
  const hasTamil = TAMIL_RE.test(text);
  const latinWords = (text.match(LATIN_WORD_RE) || []).length;
  if (hasTamil && latinWords >= 3) return 'mixed';
  if (hasTamil) return 'ta';
  return 'en';
};

const toBool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);

const toInt = (v, min, max) => {
  const n = typeof v === 'string' ? parseInt(v, 10) : v;
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r < min || r > max ? null : r;
};

const cleanText = (v, maxLen) => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t || /^(null|none|n\/a|unknown)$/i.test(t)) return null;
  return t.slice(0, maxLen);
};

/**
 * @param {object} raw     output of the AI or keyword parser
 * @param {object} ctx     { text, areaIndex, parsedBy }
 */
const normaliseParse = (raw, { text, areaIndex, parsedBy }) => {
  const r = raw && typeof raw === 'object' ? raw : {};
  const isUpdate = toBool(r.is_update, false);
  const isRequest = isUpdate ? false : toBool(r.is_request, true);

  const scriptLang = detectLanguage(text || '');
  let language = LANGUAGES.includes(r.language) ? r.language : scriptLang;
  // Tamil script present: trust the script over the model
  if (scriptLang !== 'en') language = scriptLang;

  const special = Array.isArray(r.special_needs)
    ? [...new Set(r.special_needs.map((s) => String(s).toLowerCase().trim()).filter((s) => SPECIAL_NEEDS.includes(s)))]
    : [];

  const people = toInt(r.people, 1, 5000);
  const urgency = toInt(r.urgency, 1, 5);

  return {
    is_request: isRequest,
    is_update: isUpdate,
    language,
    area: matchArea(r.area, areaIndex),
    area_raw: cleanText(r.area, 100),
    address: cleanText(r.address, 150),
    people,
    people_is_estimate: people ? toBool(r.people_is_estimate, false) : false,
    need: NEEDS.includes(r.need) ? r.need : 'other',
    special_needs: special,
    urgency: urgency || 3,
    summary: cleanText(r.summary, 200),
    parsed_by: parsedBy,
  };
};

module.exports = {
  NEEDS,
  SPECIAL_NEEDS,
  LANGUAGES,
  normName,
  buildAreaIndex,
  matchArea,
  detectLanguage,
  normaliseParse,
};
