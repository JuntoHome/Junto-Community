import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { type ContactGroup, INCOMPLETE_STATES, type TableCounts } from "./table-rows";
import { CONTACT_GROUP_WORDS, type TableFilters, type TableViewAction } from "./table-view";

// Plain language, no em-dashes.
const TEXT = {
  label: "Show only",
  completed: "Search completed",
  incomplete: "Search incomplete",
  businesses: (count: number) => (count === 1 ? "business" : "businesses"),
} as const;

const GROUPS: readonly { group: ContactGroup; icon: IconName }[] = [
  { group: "verified", icon: "check" },
  { group: "unverified", icon: "alert" },
  { group: "general", icon: "mail" },
  { group: "none", icon: "close" },
];

/**
 * The shortlist's contacts at a glance, and one-click filters: how many businesses have a verified
 * email, an unverified lead, a general inbox or no contact info, and how many searches finished or
 * didn't. Pressing one shows only those businesses. Two contact ones pressed show either; a contact
 * one and a search one show both together. One with no business can't be pressed.
 */
export function QuickFilters({
  counts,
  filters,
  searchOn,
  dispatch,
}: {
  counts: TableCounts;
  filters: TableFilters;
  /** Find contacts is on. Without it only "No contact info" means anything. */
  searchOn: boolean;
  dispatch: (action: TableViewAction) => void;
}) {
  const all = [
    ...GROUPS.map(({ group, icon }) => ({
      key: group,
      icon,
      label: CONTACT_GROUP_WORDS[group],
      count: counts[group],
      on: filters.groups.includes(group),
      action: { type: "toggle-group", group } as const,
    })),
    { key: "completed", icon: "check", label: TEXT.completed, count: counts.completed, on: filters.states.includes("completed"), action: { type: "toggle-states", states: ["completed"] } },
    {
      key: "incomplete",
      icon: "info",
      label: TEXT.incomplete,
      count: counts.incomplete,
      on: INCOMPLETE_STATES.every((state) => filters.states.includes(state)),
      action: { type: "toggle-states", states: INCOMPLETE_STATES },
    },
  ] as const satisfies readonly { key: string; icon: IconName; label: string; count: number; on: boolean; action: TableViewAction }[];

  const chips = searchOn ? all : all.filter((chip) => chip.key === "none");
  return (
    <ul aria-label={TEXT.label} className="relative flex min-w-0 gap-2 max-sm:-mx-4 max-sm:w-[calc(100%+2rem)] max-sm:overflow-x-auto max-sm:px-4 max-sm:py-1 sm:flex-wrap">
      {chips.map(({ key, icon, label, count, on, action }) => (
        <li key={key} className="shrink-0">
          <button
            type="button"
            aria-pressed={on}
            disabled={count === 0 && !on}
            onClick={() => dispatch(action)}
            className={cn(
              "inline-flex min-h-9 cursor-pointer whitespace-nowrap items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-semibold transition-colors disabled:cursor-default max-md:min-h-11",
              on ? "border-navy bg-navy text-white" : "border-sand bg-white text-slate enabled:hover:border-navy enabled:hover:bg-mist enabled:hover:text-ink disabled:text-subtle",
            )}
          >
            <Icon name={icon} size={13} strokeWidth={2.5} className="shrink-0" />
            {label}
            <span className={cn("rounded-full px-1.5 text-xs leading-5 tabular-nums", on ? "bg-white/20" : "bg-parchment")}>{count}</span>
            <span className="sr-only">{TEXT.businesses(count)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
