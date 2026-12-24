/** Password verification and hashing shared by user lifecycle routes. */
import bcrypt from 'bcrypt';
import { z } from 'zod';
import logger from '../../infrastructure/logging';
import { passwordProblem } from '../../shared/passwordPolicy';

export const NewPasswordSchema = z.string().superRefine((password, context) => {
  const problem = passwordProblem(password);
  if (problem) context.addIssue({ code: 'custom', message: `Password ${problem}` });
});

export async function verifyPassword(
  password: string,
  passwordHash: string
): Promise<boolean | null> {
  try {
    return await bcrypt.compare(password, passwordHash);
  } catch (err) {
    logger.error({ err }, '[users] bcrypt compare error');
    return null;
  }
}

export async function hashPassword(password: string): Promise<string | null> {
  try {
    return await bcrypt.hash(password, 12);
  } catch (err) {
    logger.error({ err }, '[users] bcrypt hash error');
    return null;
  }
}
