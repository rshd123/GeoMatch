// Non-AI fallback parser: keywords and number patterns in Tamil, English and Tanglish.
// Less accurate than the AI, but works offline and never fails, so the demo keeps running.

const { normName } = require('./parserSchema');

// Order matters: the first need with a hit wins, most life-threatening first.
const NEED_KEYWORDS = {
  medical: ['insulin', 'medicine', 'medicines', 'doctor', 'doctors', 'labour pain', 'labor pain', 'delivery pain',
    'breathing', 'ambulance', 'injured', 'bleeding', 'fever', 'marundhu', 'marunthu', 'maruthuvar',
    'மருந்து', 'மருத்துவ', 'பிரசவ', 'ஆம்புலன்ஸ்', 'காய்ச்சல்'],
  rescue: ['stuck', 'trapped', 'rescue', 'boat', 'water rising', 'chest', 'neck deep', 'waist', 'terrace', 'roof',
    'maatikittom', 'maatikittu', 'mattikittom', 'sikki', 'padagu', 'bed ridden', 'bedridden',
    'சிக்கி', 'படகு', 'மார்பளவு', 'மீட்'],
  water: ['drinking water', 'kudikka thanni', 'kudineer', 'no water', 'thanni illa', 'குடிநீர்', 'தண்ணீர் இல்லை'],
  food: ['food', 'milk', 'saapadu', 'sapadu', 'saappadu', 'hungry', 'unavu', 'உணவு', 'பால்', 'சாப்பாடு'],
  shelter: ['shelter', 'place to stay', 'thangum idam', 'தங்கும் இடம்'],
};

const SPECIAL_KEYWORDS = {
  pregnant: ['pregnant', 'karpini', 'garbini', 'labour', 'கர்ப்பிணி', 'பிரசவ'],
  infant: ['baby', 'infant', 'newborn', 'kaikozhandhai', 'kai kuzhandhai', 'months old', 'கைக்குழந்தை'],
  children: ['kids', 'children', 'child', 'kuzhandhaigal', 'pasanga', 'குழந்தைகள்'],
  elderly: ['old', 'elderly', 'aged', 'thatha', 'paati', 'patti', 'vayasu', 'senior', 'வயதான', 'முதியவர்'],
  disabled: ['wheelchair', 'disabled', 'bed ridden', 'bedridden', 'handicapped', 'மாற்றுத்திறனாளி'],
  medical_condition: ['diabetic', 'diabetes', 'insulin', 'dialysis', 'heart patient', 'asthma', 'bp patient'],
};

const NOT_REQUEST = ['stay safe', 'avoid ', 'pray for', 'praying', 'be careful', 'alert:', 'warning'];
const UPDATE_WORDS = ['rescued', 'has been rescued', 'are safe now', 'reached safely', 'update:', 'no longer need',
  'help received', 'மீட்கப்பட்டனர்'];
const URGENT_WORDS = ['urgent', 'asap', 'immediately', 'please help', 'help pannunga', 'udane', 'உடனே', 'rising',
  'chest', 'neck', 'labour', 'bed ridden', 'bedridden', 'alone', 'thaniya', '!!'];

// "5 per", "5 people", "12 members", "3 of us", "family of 3", "3 பேர்", "50க்கும் மேற்பட்டோர்"
const PEOPLE_PATTERNS = [
  /family of (\d{1,4})/i,
  /(\d{1,4})\s*(?:per|pear|people|persons|members|peoples|of us|naanga|nanga|பேர்|பேரு|பேருக்கு)/i,
  /(\d{1,4})\s*(?:க்கும்|kkum)?\s*(?:மேற்பட்டோர்|mela|more)/i,
];
const FAMILY_PATTERN = /(\d{1,3})\s*(?:families|family|kudumbam|kudumbangal|குடும்பங்கள்|குடும்பம்)/i;

const hasAny = (text, words) => words.some((w) => text.includes(w));

const findArea = (lower, areas) => {
  // longest spelling first so "besant nagar" beats "adyar" style partial hits
  const spellings = [];
  for (const a of areas) {
    for (const s of [a.name, a.tamil_name, ...(a.aliases || [])].filter(Boolean)) {
      spellings.push({ s: normName(s), name: a.name });
    }
  }
  spellings.sort((x, y) => y.s.length - x.s.length);
  const text = normName(lower);
  let best = null;
  for (const { s, name } of spellings) {
    const idx = text.indexOf(s);
    if (idx >= 0 && (best === null || idx < best.idx)) best = { idx, name };
  }
  return best ? best.name : null;
};

const findPeople = (text) => {
  const fam = FAMILY_PATTERN.exec(text);
  if (fam && !/family of/i.test(fam[0])) return { people: parseInt(fam[1], 10) * 4, estimate: true };
  for (const re of PEOPLE_PATTERNS) {
    const m = re.exec(text);
    if (m) return { people: parseInt(m[1], 10), estimate: false };
  }
  // single person words
  if (/\b(oru|one|a)\s+(old|elderly|patient|man|woman|lady|thatha|paati)\b|பெண்ணுக்கு|patient,/i.test(text)) {
    return { people: 1, estimate: false };
  }
  return { people: null, estimate: false };
};

/**
 * @param {string} text   message (contacts already removed)
 * @param {Array} areas   rows from chennai_areas: { name, tamil_name, aliases }
 * @returns raw parse (pass through normaliseParse)
 */
const keywordParse = (text, areas = []) => {
  const lower = String(text || '').toLowerCase();

  const isUpdate = hasAny(lower, UPDATE_WORDS);
  let need = 'other';
  for (const [n, words] of Object.entries(NEED_KEYWORDS)) {
    if (hasAny(lower, words)) {
      need = n;
      break;
    }
  }
  const special = Object.entries(SPECIAL_KEYWORDS)
    .filter(([, words]) => hasAny(lower, words))
    .map(([k]) => k);
  const isRequest = !isUpdate && !(need === 'other' && hasAny(lower, NOT_REQUEST));

  const { people, estimate } = findPeople(text);

  let urgency = 3;
  if (need === 'rescue' || need === 'medical') urgency = 4;
  if (hasAny(lower, URGENT_WORDS) && (need === 'rescue' || need === 'medical')) urgency = 5;
  if (special.includes('pregnant') && need !== 'other') urgency = 5;
  if (need === 'other') urgency = 2;
  if (/safe|first floor la safe|we are ok/i.test(lower) && need === 'food') urgency = 2;

  return {
    is_request: isRequest,
    is_update: isUpdate,
    area: findArea(lower, areas),
    address: null, // keyword parser cannot reliably pull out street names
    people,
    people_is_estimate: estimate,
    need,
    special_needs: special,
    urgency,
    summary: null,
  };
};

module.exports = { keywordParse };
