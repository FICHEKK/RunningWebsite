const pad = n => String(n).padStart(2, '0');
export const num = (v, digits = 0) => v.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const pace = s => { s = Math.round(s); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
export const clock = s => s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s % 3600 / 60))}:${pad(s % 60)}` : pace(s);
export const hours = s => `${Math.floor(s / 3600)}h ${pad(Math.floor(s % 3600 / 60))}m`;
export const day = (t, year = true) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: year ? 'numeric' : undefined });
export const month = (t, year) => new Date(t).toLocaleDateString('en-GB', { month: 'short', year: year ? 'numeric' : undefined });
