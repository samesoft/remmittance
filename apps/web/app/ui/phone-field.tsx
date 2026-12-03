"use client";

import { SearchSelect, type SearchOption } from "./search-select";

export function PhoneField({
  id,
  country,
  countries,
  national,
  onCountry,
  onNational,
  onBlur,
  required = false,
  invalid = false,
  describedBy,
}: {
  id: string;
  country: string;
  countries: Array<{ code: string; name: string; callingCode: string }>;
  national: string;
  onCountry: (country: string) => void;
  onNational: (national: string) => void;
  onBlur: () => void;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  const options: SearchOption[] = countries.map((item) => ({
    value: item.code,
    label: `${item.name} +${item.callingCode}`,
  }));
  return (
    <div className="ui-phone">
      <div>
        <label className="ui-sublabel" htmlFor={`${id}-country`}>
          Calling country
        </label>
        <SearchSelect
          id={`${id}-country`}
          label="Calling country"
          value={country}
          options={options}
          placeholder="Select a country"
          onChange={onCountry}
        />
      </div>
      <div>
        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={national}
          required={required || undefined}
          aria-required={required || undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(event) => onNational(event.target.value)}
          onBlur={onBlur}
        />
      </div>
    </div>
  );
}
