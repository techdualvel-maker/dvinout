import { z } from 'zod';

// Shared zod pieces. Optional text arrives as '' from inputs; these turn it into undefined/null.
export const optionalText = (max = 200) => z.string().trim().max(max).optional().or(z.literal('')).transform((v) => v || null);
export const requiredText = (label, min = 1, max = 200) =>
  z.string().trim().min(min, `${label} is required.`).max(max, `${label} is too long.`);
export const optionalEmail = z.string().trim().email('Enter a valid email.').optional().or(z.literal('')).transform((v) => v || null);
export const optionalPhone = z
  .string()
  .trim()
  .regex(/^\+?[\d\s()\-.]{7,20}$/, 'Enter a valid phone number.')
  .optional()
  .or(z.literal(''))
  .transform((v) => v || null);
export const optionalId = z.string().optional().or(z.literal('')).transform((v) => v || null);
export const optionalDate = z.string().optional().or(z.literal('')).transform((v) => v || null);
export const money = z.coerce.number({ message: 'Enter a number.' }).min(0, 'Cannot be negative.');

export const PASSWORD_RULES = [
  ['len', '10+ characters', (v) => v.length >= 10],
  ['lower', 'Lowercase', (v) => /[a-z]/.test(v)],
  ['upper', 'Uppercase', (v) => /[A-Z]/.test(v)],
  ['digit', 'Number', (v) => /\d/.test(v)],
  ['symbol', 'Symbol', (v) => /[^A-Za-z0-9]/.test(v)],
];

export const strongPassword = z
  .string()
  .refine((v) => PASSWORD_RULES.every(([, , test]) => test(v)), 'Use 10+ characters with upper and lower case, a number and a symbol.');

// Drops nulls so PATCH bodies only carry what the form has.
export function compact(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}
