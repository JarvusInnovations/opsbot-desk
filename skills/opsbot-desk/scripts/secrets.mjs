// What tokens and keys of well-known services begin with. The hook of the harness masks by it, and
// the Desk's server and page refuse an answer with one in it.
export const KNOWN_SECRETS =
  /\b(?:gh[a-z]_|github_pat_|glpat-|npm_|sk-|pk_|rk_|xox[a-z]-|xapp-|AKIA|ASIA|AIza|ya29\.|eyJ)[\w./+=-]{6,}/g;
