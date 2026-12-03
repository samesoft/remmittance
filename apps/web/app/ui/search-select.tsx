"use client";

import { useId, useMemo, useState, type KeyboardEvent } from "react";

export type SearchOption = {
  value: string;
  label: string;
};

export function SearchSelect({
  id,
  value,
  options,
  onChange,
  placeholder,
  required = false,
  invalid = false,
  describedBy,
  label,
}: {
  id: string;
  value: string;
  options: SearchOption[];
  onChange: (value: string) => void;
  placeholder: string;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
  label?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = options.find((option) => option.value === value);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? options.filter((option) => `${option.label} ${option.value}`.toLowerCase().includes(needle))
      : options;
    return matches.slice(0, 80);
  }, [options, query]);
  const shown = open ? query : selected?.label ?? "";

  function choose(next: string): void {
    onChange(next);
    setQuery("");
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((current) => Math.min(current + (open ? 1 : 0), Math.max(visible.length - 1, 0)));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      setActive((current) => Math.max(current - 1, 0));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const option = visible[active] ?? visible[0];
      if (option && (open || query.trim().length > 0)) {
        choose(option.value);
      }
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
      setQuery("");
    }
  }

  return (
    <div className="ui-combo">
      <input
        id={id}
        role="combobox"
        type="text"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && visible[active] ? `${id}-option-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-required={required || undefined}
        aria-describedby={describedBy}
        required={required || undefined}
        value={shown}
        placeholder={selected ? selected.label : placeholder}
        autoComplete="off"
        onFocus={() => {
          setOpen(true);
          setQuery("");
          setActive(Math.max(visible.findIndex((option) => option.value === value), 0));
        }}
        onBlur={() => {
          setOpen(false);
          setQuery("");
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {open ? (
        <ul id={listId} className="ui-combo-list" role="listbox">
          {visible.length === 0 ? <li className="ui-combo-empty">No matches</li> : null}
          {visible.map((option, index) => (
            <li
              key={option.value}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={option.value === value}
              className={index === active ? "is-active" : undefined}
              onMouseDown={(event) => {
                event.preventDefault();
                choose(option.value);
              }}
            >
              {option.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
