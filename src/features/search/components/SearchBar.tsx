"use client";

import React, { useRef, useEffect } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/shared/ui/primitives";

/** the search API refuses longer queries */
const MAX_QUERY_LENGTH = 200;

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  isLoading: boolean;
  autoFocus?: boolean;
}

export const SearchBar: React.FC<SearchBarProps> = ({
  value,
  onChange,
  isLoading,
  autoFocus = true,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  return (
    <div className="relative flex items-center">
      <Search
        className="absolute left-4 opacity-50 text-[var(--color-text-body)] pointer-events-none"
        size={20}
      />
      <Input
        ref={inputRef}
        type="text"
        maxLength={MAX_QUERY_LENGTH}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search people, places, or events…"
        aria-label="Search the archive"
        aria-busy={isLoading}
        className="pl-12 pr-16 text-base sm:text-lg"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          className="absolute right-0 flex min-h-[44px] min-w-[44px] items-center justify-center opacity-50 hover:opacity-100 transition-opacity text-[var(--color-text-body)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)] rounded-sm"
          aria-label="Clear search"
        >
          <X size={18} />
        </button>
      )}
      {isLoading && (
        <div
          className="absolute right-12 h-4 w-4 animate-spin rounded-full border-2 border-[var(--color-accent-text)] border-t-transparent motion-reduce:animate-none"
          aria-hidden="true"
        />
      )}
    </div>
  );
};
