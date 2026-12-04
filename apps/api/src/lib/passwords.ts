import bcrypt from "bcryptjs";
import { createHash, randomInt } from "node:crypto";
import { HttpError } from "./errors.js";

/** bcrypt cost 12: about 250 ms per guess on a server CPU, the OWASP-recommended range. */
const ROUNDS = 12;

/** Key for the per-email sign-in lock (login_throttle); hashed so the table holds no addresses. */
export const loginThrottleKey = (email: string) => createHash("sha256").update(`login:${email.trim().toLowerCase()}`).digest("hex");

export const hashPassword = (plain: string) => bcrypt.hash(plain, ROUNDS);
export const verifyPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

/** Used to keep login timing the same whether or not the email exists. */
export const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", ROUNDS);

const WORDS = [
  "anchor", "basil", "beacon", "birch", "canal", "cedar", "cobalt", "comet", "coral", "delta", "dune", "ember",
  "fern", "fjord", "gale", "garnet", "harbor", "hazel", "heron", "indigo", "island", "jade", "kite", "lagoon",
  "lantern", "maple", "meadow", "mesa", "moss", "nectar", "nova", "oasis", "onyx", "orchid", "palm", "pebble",
  "pine", "quartz", "quill", "raven", "reef", "ridge", "saffron", "sand", "spruce", "summit", "tidal", "willow",
];

/**
 * Temporary password, e.g. "cedar-raven-4821-moss": three words from 48 and a 4-digit number,
 * about 31 bits. Good for a one-time hand-over: it must be replaced at first sign-in, and failed
 * sign-ins lock the address after five tries.
 */
export function temporaryPassword(): string {
  const pick = () => WORDS[randomInt(WORDS.length)];
  return `${pick()}-${pick()}-${randomInt(1000, 10000)}-${pick()}`;
}

/** Words people build weak passwords from; "Password@2026" is still "password". */
const WEAK_BASES = new Set([
  "password", "passw", "pass", "qwerty", "qwertyuiop", "asdf", "asdfgh", "zxcvbn", "letmein", "welcome", "admin",
  "administrator", "login", "iloveyou", "monkey", "dragon", "sunshine", "princess", "football", "cricket",
  "abc", "abcdef", "abcdefgh", "test", "temp", "secret", "super", "user", "default", "changeme", "teamexpenses",
  "expenses", "expense", "company",
]);

export type BreachChecker = (password: string) => Promise<number | null>;

/**
 * Have I Been Pwned "range" API: only the first 5 characters of the SHA-1 hash leave the server, and
 * padding hides which suffix we were looking for. Returns how often the password appears in known
 * breaches, or null when the service can't be reached (the other checks still apply then).
 */
export const pwnedPasswordsChecker: BreachChecker = async (password) => {
  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "team-expense-manager" },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    for (const line of (await res.text()).split("\n")) {
      const [s, n] = line.trim().split(":");
      if (s === suffix) return Number(n) || 0;
    }
    return 0;
  } catch {
    return null;
  }
};

const fail = (message: string) => new HttpError(400, "weak_password", message, "newPassword");

/**
 * Rules for a new password, on top of the length rule in the shared schema: not guessable from the
 * person's own details, not a dressed-up common word, and not seen in a data breach.
 */
export async function assertAcceptablePassword(
  password: string,
  who: { email: string; name: string; company?: string },
  breachChecker: BreachChecker | null,
): Promise<void> {
  const lower = password.toLowerCase();
  if (new Set(lower).size <= 3) throw fail("Use more different characters. Three or four random words work well");

  const personal = [who.email.split("@")[0] ?? "", ...who.name.split(/\s+/), who.company ?? ""]
    .map((p) => p.toLowerCase().replace(/[^a-z0-9]/g, ""))
    .filter((p) => p.length >= 4);
  if (personal.some((p) => lower.replace(/[^a-z0-9]/g, "").includes(p))) {
    throw fail("Don't use your name, email or the company name in your password");
  }

  const letters = lower.replace(/[^a-z]/g, "");
  if (WEAK_BASES.has(letters) || /^(.+?)\1+$/.test(lower) || /(0123456789|1234567890|9876543210|qwertyuiop)/.test(lower)) {
    throw fail("That password is too easy to guess. Three or four random words work well");
  }

  if (breachChecker) {
    const seen = await breachChecker(password);
    if (seen && seen > 0) {
      throw fail(
        `This password has appeared in ${seen.toLocaleString("en-IN")} data breach${seen === 1 ? "" : "es"}, so attackers try it first. Choose a different one`,
      );
    }
  }
}
