// Aufteilung in Gruppen (ohne Datenbank, damit einzeln testbar)
// „Gruppen mit höchstens k“: niemand bleibt allein – dann lieber eine Gruppe mit k + 1
function groupCount(n, mode, k) {
  if (n < 1) return 0;
  if (mode === 'count') return Math.min(n, Math.max(1, k));
  if (k <= 1) return n;
  const c = Math.ceil(n / k);
  return c > 1 && Math.floor(n / c) < 2 ? c - 1 : c;
}
module.exports = { groupCount };
