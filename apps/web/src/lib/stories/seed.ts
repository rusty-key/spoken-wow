/** The only databases test stories may go into. Production's is called `spoken`. */
const DEVELOPMENT = ["spoken_dev", "spoken_prod_copy"];

/**
 * Why the test stories may not be written, or null when they may. The name is asked for as well
 * as read back, so an environment file that points somewhere unexpected stops the run.
 */
export function seedTarget(asked: string | undefined, connected: string): string | null {
  if (asked === undefined || !DEVELOPMENT.includes(asked)) {
    return `Refused: name the database to seed, one of ${DEVELOPMENT.join(", ")}.`;
  }
  return asked === connected ? null : `Refused: ${asked} was asked for, but DATABASE_URL is ${connected}.`;
}
