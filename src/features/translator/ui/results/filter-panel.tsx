import { type ReactNode, useId } from "react";
import { cn } from "@/lib/cn";
import { SEARCH_STATE_WORDS, SEARCH_STATES } from "../../discovery";
import { type SelectOption, Select } from "./select";
import { MIN_SCORES, type TableFilters, type TableViewAction } from "./table-view";

// Plain language, no em-dashes.
const TEXT = {
  company: "Company",
  contact: "Contact or title",
  contactInfo: "Email or phone",
  location: "Location",
  anyLocation: "Any location",
  cityState: "City and state",
  stateOnly: "State only",
  score: "Score",
  anyScore: "Any score",
  atLeast: (score: number) => `${score} or more`,
  status: "Contact search status",
  sameCompany: "Same company name as another row",
  latestRun: "In the latest contact search",
} as const;

export const fieldClasses =
  "h-11 w-full min-w-0 rounded-lg border border-field bg-white px-3 text-[15px] text-ink transition-colors placeholder:text-subtle hover:border-navy focus:border-navy focus:ring-3 focus:ring-gold/20 focus:outline-none";

/**
 * The filters for one column each, and by search status. All of them apply together, as you type.
 * Without Find contacts there is no search to filter by. Location shows only when the shortlist has
 * more than one.
 */
export function FilterPanel({
  filters,
  locations,
  searchOn,
  dispatch,
}: {
  filters: TableFilters;
  locations: readonly string[];
  searchOn: boolean;
  dispatch: (action: TableViewAction) => void;
}) {
  const set = (change: Partial<TableFilters>) => dispatch({ type: "filter", change });
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-sand bg-panel p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(["company", "contact", "contactInfo"] as const).map((key) => (
          <Field key={key} label={TEXT[key]}>
            {(id) => (
              <input id={id} type="text" autoComplete="off" value={filters[key]} onChange={(event) => set({ [key]: event.target.value })} className={fieldClasses} />
            )}
          </Field>
        ))}
        <Select
          label={TEXT.score}
          icon="gauge"
          value={filters.minScore === null ? "" : String(filters.minScore)}
          highlight={filters.minScore !== null}
          onChange={(value) => set({ minScore: value === "" ? null : Number(value) })}
          options={[
            { value: "", label: TEXT.anyScore, leading: <ScoreMeter filled={0} /> },
            ...MIN_SCORES.map((score, index) => ({ value: String(score), label: TEXT.atLeast(score), leading: <ScoreMeter filled={MIN_SCORES.length - index} /> })),
          ]}
        />
        {(locations.length > 1 || filters.location !== null) && (
          <Select
            label={TEXT.location}
            icon="pin"
            value={filters.location ?? ""}
            highlight={filters.location !== null}
            searchable={locations.length > 8}
            onChange={(value) => set({ location: value === "" ? null : value })}
            options={locationOptions(locations, filters.location)}
          />
        )}
      </div>

      {searchOn && (
        <fieldset>
          <legend className="text-sm font-semibold text-ink">{TEXT.status}</legend>
          <div className="mt-1 flex flex-wrap gap-x-5">
            {SEARCH_STATES.map((state) => (
              <Tick key={state} label={SEARCH_STATE_WORDS[state]} checked={filters.states.includes(state)} onChange={() => dispatch({ type: "toggle-states", states: [state] })} />
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-x-5 border-t border-sand pt-2">
        <Tick label={TEXT.sameCompany} checked={filters.sameCompany} onChange={() => set({ sameCompany: !filters.sameCompany })} />
        {searchOn && <Tick label={TEXT.latestRun} checked={filters.latestRun} onChange={() => set({ latestRun: !filters.latestRun })} />}
      </div>
    </div>
  );
}

/**
 * Any location first, then the places with a city, then those with only a state. A location a new
 * search took out of the list stays choosable while it is the filter.
 */
function locationOptions(locations: readonly string[], current: string | null): SelectOption[] {
  const all = [...new Set([...locations, ...(current === null ? [] : [current])])];
  const place = (location: string, group: string): SelectOption => ({ value: location, label: location, group, icon: "pin" });
  return [
    { value: "", label: TEXT.anyLocation, icon: "globe" },
    ...all.filter((location) => location.includes(",")).map((location) => place(location, TEXT.cityState)),
    ...all.filter((location) => !location.includes(",")).map((location) => place(location, TEXT.stateOnly)),
  ];
}

/** Four small bars, `filled` of them dark: how high a score the option asks for. Decorative. */
function ScoreMeter({ filled }: { filled: number }) {
  return (
    <span className="flex h-3.5 items-end gap-px">
      {[0, 1, 2, 3].map((bar) => (
        <span key={bar} className={cn("w-[3px] rounded-[1px]", bar < filled ? "bg-navy" : "bg-fog")} style={{ height: `${40 + bar * 20}%` }} />
      ))}
    </span>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** A tick box with its words, at least 40px high (44px on a phone). */
export function Tick({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: () => void; disabled?: boolean }) {
  return (
    <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-[15px] text-ink has-disabled:cursor-default has-disabled:text-muted max-md:min-h-11">
      <input type="checkbox" checked={checked} onChange={onChange} disabled={disabled} className="size-[18px] shrink-0 cursor-pointer accent-navy disabled:cursor-default" />
      {label}
    </label>
  );
}
