// Live durations for display. The server sends timestamps; the browser only counts forward from them
// (corrected by the server clock offset), so a refresh, a new tab or another device all show the same.

const ms = (iso) => Date.parse(iso);

export function liveSession(session, now) {
  if (!session) return null;
  const start = ms(session.clock_in_at);
  const end = session.clock_out_at ? ms(session.clock_out_at) : session.status === 'open' ? now : null;
  let breakMs = 0;
  let currentBreakMs = null;
  for (const b of session.breaks) {
    if (b.ended_at) breakMs += ms(b.ended_at) - ms(b.started_at);
    else if (b.status === 'open' && session.status === 'open') {
      currentBreakMs = now - ms(b.started_at);
      breakMs += currentBreakMs;
    }
  }
  const total = end === null ? null : Math.max(0, end - start);
  return {
    total: total === null ? null : total / 1000,
    breaks: breakMs / 1000,
    net: total === null ? null : Math.max(0, total - breakMs) / 1000,
    currentBreak: currentBreakMs === null ? null : currentBreakMs / 1000,
    breakCount: session.breaks.length,
  };
}

export function liveToday(sessions, now) {
  return sessions.reduce(
    (acc, s) => {
      const t = liveSession(s, now);
      acc.total += t.total || 0;
      acc.breaks += t.breaks || 0;
      acc.net += t.net || 0;
      acc.breakCount += t.breakCount;
      return acc;
    },
    { total: 0, breaks: 0, net: 0, breakCount: 0 },
  );
}

