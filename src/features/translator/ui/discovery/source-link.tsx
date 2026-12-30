import { Icon } from "@/components/ui/icon";
import { DISCOVERY_TEXT } from "../../discovery";

/**
 * The page a contact was found on, as a link that opens in a new tab, so its evidence can be checked.
 * Only for an address from a search result: `discovery/schema.ts` lets nothing but a public http(s)
 * address into one, and it is checked again here. A value from the spreadsheet is never a link.
 * `noreferrer` keeps our address from the page.
 */
export function SourceLink({ url, children }: { url: string; children?: string }) {
  if (!/^https?:\/\//i.test(url)) return <span className="wrap-anywhere">{url}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={url}
      className="wrap-anywhere text-navy underline decoration-navy/30 underline-offset-2 hover:text-navy hover:decoration-navy"
    >
      {children ?? url}
      <Icon name="external" size={13} className="ml-1 inline shrink-0 align-[-1px]" />
      <span className="sr-only"> {DISCOVERY_TEXT.card.newTab}</span>
    </a>
  );
}
