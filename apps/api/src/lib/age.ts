/** Age groups for head counts and trends, youngest first; the last is for records without a real birth date. */
export const AGE_GROUPS = [
  'Children (0–12)',
  'Youth (13–21)',
  'Young adults (22–35)',
  'Adults (36–59)',
  'Seniors (60 and up)',
  'Birth date not recorded',
];

/** The index into AGE_GROUPS of someone born on `birth` at the moment `at`. Erased people carry 1900-01-01. */
export const ageGroup = (birth: string, at: string) =>
  `CASE WHEN ${birth} IS NULL OR ${birth} < '1901-01-01' THEN ${AGE_GROUPS.length - 1}
        ELSE width_bucket(date_part('year', age(${at}, ${birth})), ARRAY[13, 22, 36, 60]::float8[]) END`;

/** Every group in order, with zeros where nobody was counted. */
export function byAge<T extends { g: number; total: number; male: number; female: number; unknown: number }>(
  rows: T[],
) {
  return AGE_GROUPS.map((label, g) => {
    const r = rows.find((x) => x.g === g);
    return {
      label,
      total: r?.total ?? 0,
      male: r?.male ?? 0,
      female: r?.female ?? 0,
      unknown: r?.unknown ?? 0,
    };
  });
}
