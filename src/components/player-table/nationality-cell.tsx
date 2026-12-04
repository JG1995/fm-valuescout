import zanzibarFlag from "@/assets/flags/zanzibar.svg";
import { NATION_COUNTRY_CODES } from "@/utils/nations";

type NationalityFlag =
  | { type: "package"; countryCode: string }
  | { type: "asset"; source: string };

export function nationalityFlagFor(
  nationality: string,
): NationalityFlag | undefined {
  if (nationality === "Zanzibar") {
    return { type: "asset", source: zanzibarFlag };
  }
  const countryCode = NATION_COUNTRY_CODES[nationality];
  return countryCode ? { type: "package", countryCode } : undefined;
}

export function NationalityCell({
  nationalities,
}: {
  nationalities: readonly string[];
}) {
  if (nationalities.length === 0) {
    return "—";
  }

  const uniqueNationalities = [...new Set(nationalities)];

  return (
    <span className="flex h-full min-w-0 items-center gap-1">
      {uniqueNationalities.map((nationality, index) => {
        const isPrimary = index === 0;
        const flag = nationalityFlagFor(nationality);
        if (!flag) {
          return (
            <span
              key={nationality}
              className={
                isPrimary
                  ? "min-w-0 truncate"
                  : "min-w-0 truncate text-xs text-on-surface-variant"
              }
              title={nationality}
            >
              {nationality}
            </span>
          );
        }
        if (flag.type === "asset") {
          return (
            <img
              key={nationality}
              alt={nationality}
              aria-label={nationality}
              className={
                isPrimary
                  ? "block h-3.5 w-auto shrink-0"
                  : "block h-3 w-auto shrink-0 opacity-70"
              }
              src={flag.source}
              title={nationality}
            />
          );
        }
        return (
          <span
            key={nationality}
            aria-label={nationality}
            className={
              isPrimary
                ? `flag:${flag.countryCode} block shrink-0 [--CountryFlagIcon-height:0.875rem]`
                : `flag:${flag.countryCode} block shrink-0 opacity-70 [--CountryFlagIcon-height:0.75rem]`
            }
            role="img"
            title={nationality}
          />
        );
      })}
    </span>
  );
}
