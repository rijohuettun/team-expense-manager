import bcrypt from "bcryptjs";
import { randomInt } from "node:crypto";

const ROUNDS = 12;

export const hashPassword = (plain: string) => bcrypt.hash(plain, ROUNDS);
export const verifyPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

/** Used to keep login timing the same whether or not the email exists. */
export const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", ROUNDS);

/** Readable temporary password, e.g. "kite-7392-moss". No look-alike characters. */
export function temporaryPassword(): string {
  const words = ["kite", "moss", "reef", "dune", "fern", "lake", "pine", "sand", "wave", "clay", "gale", "palm"];
  const pick = () => words[randomInt(words.length)];
  return `${pick()}-${randomInt(1000, 10000)}-${pick()}`;
}
