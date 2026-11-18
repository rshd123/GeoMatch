// Strip contact details from text before it leaves our server (e.g. to the AI).
// Phone numbers are kept separately so a coordinator can still call back.

// Indian mobile / landline patterns: +91 98400 12345, 098400-12345, 9840012345, 044 2345 6789
const PHONE_RE = /(?:\+?91[\s-]?|0)?(?:\d[\s-]?){9}\d/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const digitsOnly = (s) => s.replace(/\D/g, '');

/**
 * @returns {{ text: string, phones: string[] }} text with contacts replaced by [phone]/[email]
 */
const redactContacts = (input) => {
  const phones = [];
  let text = String(input || '').replace(PHONE_RE, (match) => {
    const d = digitsOnly(match);
    // 10+ digits only: avoids eating "3rd street", house numbers, "50" people, etc.
    if (d.length < 10) return match;
    phones.push(d.length > 10 ? `+${d.replace(/^0/, '')}` : d);
    return '[phone]';
  });
  text = text.replace(EMAIL_RE, '[email]');
  return { text, phones };
};

module.exports = { redactContacts };
