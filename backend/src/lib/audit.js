/** Writes one structured line per security-relevant event to the server log. */
function audit(req, { action, entityType = null, entityId = null, outcome = 'success', details = {} }) {
  if (process.env.NODE_ENV === 'test') return;
  const user = req.user;
  console.log(JSON.stringify({ audit: action, outcome, entityType, entityId, userId: user ? user.id : null, role: user ? user.role : null, ip: req.ip, requestId: req.id, details, at: new Date().toISOString() }));
}

module.exports = { audit };
