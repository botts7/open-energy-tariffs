/** The line to log for a warning. In GitHub Actions it also shows on the run's summary page. */
export function warning(text, { actions = process.env.GITHUB_ACTIONS === 'true' } = {}) {
  if (!actions) return `  WARNING ${text}`;
  return `::warning::${String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`;
}
