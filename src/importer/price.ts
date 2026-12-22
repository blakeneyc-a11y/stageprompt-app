/** What Claude Opus 5.6 charges, in dollars a token. */
export const DOLLARS_IN = 4 / 1e6, DOLLARS_OUT = 20 / 1e6
/** A cached script costs a quarter more to store, then a twentieth of the price each time it is read back. */
export const CACHE_WRITE = 1.25, CACHE_READ = 0.05
