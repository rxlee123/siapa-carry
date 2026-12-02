/**
 * Instance-level settings for this deployment of Siapa Carry?.
 */
export type InstanceSettings = {
  /** The Product's name on this Instance, shown in the header and page titles. */
  name: string;
  /** Language when the visitor has no `lang` cookie. `auto` reads Accept-Language. */
  defaultLocale: "auto" | "en" | "ms";
  /** CSP `frame-ancestors` value, or null to omit it. */
  frameAncestors: string | null;
  /** This Instance's public repo, linked from the footer. */
  sourceUrl: string;
  /** The Team's public email for privacy and data deletion questions. */
  contactEmail: string;
  /** AI provider disclosed on /privacy. Set this to the provider used by this Instance. */
  aiProviderName: string;
  /** Provider region disclosed on /privacy, or null if no region is specified. */
  aiProviderRegion: string | null;
  /** Whether this Instance supports reading photos and scanned Briefs with AI. */
  imageBriefs: boolean;
};

export const instance: InstanceSettings = {
  name: "Siapa Carry?",
  defaultLocale: "auto",
  frameAncestors: "'none'",
  sourceUrl: "https://github.com/rxlee123/siapa-carry",
  contactEmail: "rxlee@rxlee.com",
  aiProviderName: "ILMU",
  aiProviderRegion: "Malaysia",
  imageBriefs: true,
};
