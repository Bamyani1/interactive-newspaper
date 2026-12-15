"use client";

import React from "react";
import { ChevronDown } from "lucide-react";

const CATEGORIES = ["Campus News", "News", "Sports", "Opinion", "Arts & Entertainment"] as const;
// the archive's first and last editions bound the date pickers
const FIRST_DAY = "1950-01-01";
const LAST_DAY = "2006-12-31";

interface SearchFiltersProps {
  category: string;
  onCategoryChange: (category: string) => void;
  startDate: string;
  onStartDateChange: (date: string) => void;
  endDate: string;
  onEndDateChange: (date: string) => void;
}

export const SearchFilters: React.FC<SearchFiltersProps> = ({
  category,
  onCategoryChange,
  startDate,
  onStartDateChange,
  endDate,
  onEndDateChange,
}) => {
  return (
    <fieldset className="search-filters">
      <legend className="sr-only">Filter archive search results</legend>
      <div className="search-filter-field search-filter-field--category">
        <label htmlFor="search-category" className="search-filter-label">
          Category
        </label>
        {/* drawn by us, not the browser: Safari ignores a native menu's height */}
        <div className="search-filter-select">
          <select
            id="search-category"
            value={category}
            onChange={(e) => onCategoryChange(e.target.value)}
            className="search-filter-control"
          >
            <option value="">All Categories</option>
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <ChevronDown className="search-filter-chevron" size={18} aria-hidden />
        </div>
      </div>

      <div className="search-filter-field">
        <label htmlFor="search-start-date" className="search-filter-label">
          From<span className="sr-only"> date</span>
        </label>
        <input
          id="search-start-date"
          type="date"
          min={FIRST_DAY}
          max={endDate || LAST_DAY}
          value={startDate}
          onChange={(e) => onStartDateChange(e.target.value)}
          className="search-filter-control"
        />
      </div>

      <div className="search-filter-field">
        <label htmlFor="search-end-date" className="search-filter-label">
          To<span className="sr-only"> date</span>
        </label>
        <input
          id="search-end-date"
          type="date"
          min={startDate || FIRST_DAY}
          max={LAST_DAY}
          value={endDate}
          onChange={(e) => onEndDateChange(e.target.value)}
          className="search-filter-control"
        />
      </div>
    </fieldset>
  );
};
