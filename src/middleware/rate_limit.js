/** Limita simpla pe IP, in memorie (serverul ruleaza intr-o singura instanta). */
export function rateLimit({ max, windowMs }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of hits) if (h.reset < now) hits.delete(ip);
  }, windowMs).unref();

  return (req, res, next) => {
    const ip = req.headers["do-connecting-ip"] || req.socket.remoteAddress;
    const now = Date.now();
    let h = hits.get(ip);
    if (!h || h.reset < now) hits.set(ip, (h = { n: 0, reset: now + windowMs }));
    if (++h.n > max) {
      return res.status(429).json({ ok: false, error: "Prea multe incercari" });
    }
    next();
  };
}
