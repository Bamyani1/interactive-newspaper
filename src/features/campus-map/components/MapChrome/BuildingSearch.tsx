"use client";

/**
 * BuildingSearch
 *
 * Find a place by name, year or kind. Focusing the field lists every place
 * with a card, those built since the map included, so it doubles as the index.
 */

import { useId, useMemo, useRef, useState } from "react";
import { searchText, type Entry } from "@/features/campus-map/lib/buildings";
import styles from "./MapChrome.module.css";

export interface BuildingSearchProps {
  buildings: Entry[];
  onSelect: (id: string) => void;
}

export function BuildingSearch({ buildings, onSelect }: BuildingSearchProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const sorted = useMemo(
    () => [...buildings].sort((a, b) => a.name.localeCompare(b.name)),
    [buildings]
  );
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sorted.filter((b) => searchText(b).includes(q)) : sorted;
  }, [query, sorted]);
  const current = Math.min(active, Math.max(0, results.length - 1));

  const choose = (b: Entry) => {
    onSelect(b.id);
    setQuery("");
    setOpen(false);
    input.current?.blur();
  };

  return (
    <div
      className={styles.search}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
    >
      <label className="sr-only" htmlFor={`${listId}-input`}>
        Find a place
      </label>
      <svg className={styles.searchIcon} viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="8.5" cy="8.5" r="5.5" />
        <path d="M12.5 12.5 17 17" />
      </svg>
      <input
        id={`${listId}-input`}
        ref={input}
        className={styles.searchInput}
        type="search"
        placeholder="Find a building or place"
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={
          open && results[current] ? `${listId}-${results[current].id}` : undefined
        }
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((current + 1) % Math.max(1, results.length));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((current - 1 + results.length) % Math.max(1, results.length));
          } else if (e.key === "Enter" && results[current]) {
            e.preventDefault();
            choose(results[current]);
          } else if (e.key === "Escape") {
            e.preventDefault(); // the native clear would reopen the list
            setQuery("");
            setOpen(false);
            input.current?.blur();
          }
        }}
      />
      {open && (
        <ul id={listId} className={styles.results} role="listbox" aria-label="Places">
          {results.map((b, i) => (
            <li
              key={b.id}
              id={`${listId}-${b.id}`}
              role="option"
              aria-selected={i === current}
              className={`${styles.result} ${i === current ? styles.resultActive : ""}`}
              onPointerDown={(e) => e.preventDefault()}
              onPointerEnter={() => setActive(i)}
              onClick={() => choose(b)}
            >
              <span className={styles.resultName}>{b.name}</span>
              {b.yearBuilt && (
                <span className={styles.resultYear}>
                  {b.kind === "since" ? `since the map, ${b.yearBuilt}` : b.yearBuilt}
                </span>
              )}
            </li>
          ))}
          {results.length === 0 && (
            <li className={styles.empty} role="presentation">
              Nothing matches “{query}”. Try a hall’s name, a year or a word like “music”.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

export default BuildingSearch;
