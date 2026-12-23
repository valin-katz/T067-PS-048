export function toPaise(value) {
  if (typeof value === 'bigint') return value;
  const s = String(value).trim();
  if (s === '') return 0n;
  const m = s.match(/^([+-])?(\d+)(?:\.(\d+))?$/);
  if (!m) throw new Error(`Invalid decimal money value: "${value}"`);
  const sign = m[1] === '-' ? -1n : 1n;
  const whole = m[2];
  const fracRaw = m[3] ?? '';
  if (fracRaw.length <= 2) {
    return sign * BigInt(whole + fracRaw.padEnd(2, '0'));
  }
  const scaled = BigInt(whole + fracRaw);
  const den = 10n ** BigInt(fracRaw.length - 2);
  return sign * divRoundHalfUp(scaled, den);
}

export function divRoundHalfUp(num, den) {
  if (den <= 0n) throw new Error('Denominator must be positive');
  const sign = num < 0n ? -1n : 1n;
  const absNum = num < 0n ? -num : num;
  const q = absNum / den;
  const r = absNum % den;
  return sign * (r * 2n >= den ? q + 1n : q);
}

export function parsePercent(pct) {
  const s = String(pct).trim();
  if (s === '' || s === '0') return { num: 0n, den: 100n };
  const m = s.match(/^([+-])?(\d+)(?:\.(\d+))?$/);
  if (!m) throw new Error(`Invalid percentage value: "${pct}"`);
  const sign = m[1] === '-' ? -1n : 1n;
  const whole = m[2];
  const frac = m[3] ?? '';
  const num = sign * BigInt(whole + frac);
  const den = 10n ** BigInt(frac.length + 2);
  return { num, den };
}

export function mulPercentRound(paise, pct) {
  const { num, den } = parsePercent(pct);
  if (num === 0n || paise === 0n) return 0n;
  return divRoundHalfUp(paise * num, den);
}

export function prorateRound(paise, numerator, denominator) {
  const num = BigInt(numerator);
  const den = BigInt(denominator);
  if (num === 0n || paise === 0n) return 0n;
  return divRoundHalfUp(paise * num, den);
}

export function calcInterestPaise(principalPaise, annualPct, days, yearDays = 365) {
  if (principalPaise <= 0n || days <= 0) return 0n;
  const { num, den } = parsePercent(annualPct);
  return divRoundHalfUp(principalPaise * num * BigInt(days), den * BigInt(yearDays));
}

export function formatPaise(paise) {
  const sign = paise < 0n ? '-' : '';
  const abs = paise < 0n ? -paise : paise;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${sign}${whole.toString()}.${frac}`;
}

export function dateOf(timestamp) {
  return String(timestamp).trim().slice(0, 10);
}

function parseUtcDate(dateStr) {
  const m = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`Invalid YYYY-MM-DD date: "${dateStr}"`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function daysBetween(startDate, endDate) {
  return Math.round((parseUtcDate(endDate) - parseUtcDate(startDate)) / 86400000);
}

export function addDays(dateStr, days) {
  const d = new Date(parseUtcDate(dateStr) + days * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function ceilToMultiple(value, multiple) {
  if (multiple <= 1) return value;
  return Math.ceil(value / multiple) * multiple;
}
