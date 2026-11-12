import { describe, expect, it } from 'vitest';
import { extractClickCode } from '../src/shared/ids';
import { formatPhone, normalizePhone, waId } from '../src/shared/phone';

describe('normalizePhone (Morocco default)', () => {
  const ok: [string, string][] = [
    ['0612345678', '+212612345678'],
    ['07 12 34 56 78', '+212712345678'],
    ['06.12.34.56.78', '+212612345678'],
    ['06-12-34-56-78', '+212612345678'],
    ['+212612345678', '+212612345678'],
    ['+212 6 12 34 56 78', '+212612345678'],
    ['00212612345678', '+212612345678'],
    ['212612345678', '+212612345678'], // WhatsApp webhook format
    ['+212 0612345678', '+212612345678'], // trunk zero kept by mistake
    ['(0)5 22 12 34 56', '+212522123456'], // landline
    ['612345678', '+212612345678'],
    ['٠٦١٢٣٤٥٦٧٨', '+212612345678'], // Arabic-Indic digits
    ['+33 6 12 34 56 78', '+33612345678'], // foreign number stays international
    ['0033612345678', '+33612345678'],
  ];
  for (const [input, expected] of ok) it(`${input} -> ${expected}`, () => expect(normalizePhone(input)).toBe(expected));

  const bad = ['', '   ', 'abc', '123', '+2121234', '0912345678', '+2126123456789'];
  for (const input of bad) it(`rejects "${input}"`, () => expect(normalizePhone(input)).toBeNull());

  it('formats and converts', () => {
    expect(formatPhone('+212612345678')).toBe('+212 612 34 56 78');
    expect(waId('+212612345678')).toBe('212612345678');
  });
});

describe('extractClickCode', () => {
  it('finds the code in the prefilled text', () => {
    expect(extractClickCode("Hello! I'd like more information. [#A7K2Q]")).toBe('A7K2Q');
    expect(extractClickCode('salam [# a7k2q ]')).toBe('A7K2Q');
    expect(extractClickCode('ref #A7K2Q')).toBe('A7K2Q');
    expect(extractClickCode('no code here')).toBeNull();
    expect(extractClickCode(null)).toBeNull();
  });
});
