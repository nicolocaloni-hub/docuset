const ODD = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];

export const compact = (value: string) => value.replace(/[\s.-]/g, '').toUpperCase();

/** Lettera di controllo del codice fiscale (valida anche per i codici con omocodia). */
const cfOk = (cf: string) => {
  const sum = [...cf.slice(0, 15)].reduce((total, char, i) => {
    const n = /\d/.test(char) ? Number(char) : char.charCodeAt(0) - 65;
    return total + (i % 2 ? n : ODD[n]);
  }, 0);
  return cf[15] === String.fromCharCode(65 + (sum % 26));
};

const ibanOk = (iban: string) => {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban) || (iban.startsWith('IT') && iban.length !== 27)) return false;
  let rest = 0;
  for (const char of iban.slice(4) + iban.slice(0, 4)) for (const digit of parseInt(char, 36).toString()) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
};

/** Errore di battitura in codice fiscale o IBAN, `null` se va bene. Chi non ha un codice italiano può scrivere altro. */
export const fieldError = (id: string, value: string): string | null => {
  const text = compact(value);
  if (!text) return null;
  if (id === 'cf' && /^[A-Z0-9]{16}$/.test(text) && !cfOk(text)) return 'Il codice fiscale contiene un errore: ricontrollalo lettera per lettera.';
  if (id === 'iban' && !ibanOk(text)) return 'L’IBAN non è corretto: ricontrolla le cifre.';
  return null;
};
